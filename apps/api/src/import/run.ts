/**
 * The import itself (docs/import-plan.md, section 6). One code path serves the dry run and the
 * real run: a dry run reads, maps and validates everything and writes nothing.
 *
 * Rules that hold everywhere in this file:
 * - rows are written straight to the database, never through the app's update code, so nothing
 *   is sent to anyone and no date is reset;
 * - messages and the report carry record IDs, keys and counts, never ticket text.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Db, Queryable } from '../db/db.js'
import type { FileStore } from '../files.js'
import {
  readJson,
  records,
  type BundleAttachment,
  type BundleComment,
  type BundleHistory,
  type BundleManifest,
  type BundlePerson,
  type BundleProject,
  type BundleSource,
  type BundleTicket,
  type BundleWorklog,
} from './bundle.js'
import {
  fieldType,
  fieldValue,
  isoTime,
  kindOf,
  linkOf,
  minutesOf,
  NO_OVERRIDES,
  planStages,
  priorityOf,
  sameName,
  shortName,
  slug,
  type FieldType,
  type StageOverrides,
  type StagePlan,
} from './map.js'
import { BLOCKING, Report } from './report.js'
import { wikiToText } from './wiki.js'

export const SOURCE = 'jira'
const SYSTEM_PERSON = '__import__'
const DESCRIPTION_LIMIT = 200_000
const UPLOAD_LIMIT = 26_214_400

export interface ImportOptions {
  mode: 'dry-run' | 'apply'
  /** Required for a real run: tags every row it creates. */
  batchId?: string
  /** Limit the run to these team keys. */
  teams?: string[]
  overrides?: StageOverrides
  /** Custom field names to leave out. */
  skipFields?: string[]
  /** Where attachment bytes go. Required for a real run that includes attachments. */
  files?: FileStore
  log?: (line: string) => void
}

export class ImportBlocked extends Error {
  constructor(readonly report: Report) {
    super(
      'The import cannot run: ' +
        report.findings
          .filter((f) => BLOCKING.has(f.code))
          .map((f) => f.code)
          .join(', '),
    )
  }
}

interface RefRow {
  target_id: string
  hash: string
}

interface FieldPlan {
  name: string
  key: string
  label: string
  type: FieldType
  options: string[]
}

interface TeamPlan {
  project: BundleProject
  stages: StagePlan[]
  fields: FieldPlan[]
  /** The team is already there, empty: the import fills it and leaves its name and members. */
  adopt?: boolean
}

interface Scanned {
  team: string
  parent: string | null
  status: string
  links: { relation: string; key: string }[]
  expected: { comments?: number; attachments?: number }
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const json = (value: unknown) => JSON.stringify(value)

class Run {
  readonly report = new Report()
  readonly apply: boolean
  readonly batchId: string
  private readonly refs = new Map<string, Map<string, RefRow>>()
  private readonly dryIds = new Map<string, string>()
  readonly tickets = new Map<string, Scanned>()
  readonly plans = new Map<string, TeamPlan>()
  readonly lastStatusChange = new Map<string, string>()
  readonly perTeam = new Map<string, Record<string, number>>()

  constructor(
    readonly db: Db,
    readonly source: BundleSource,
    readonly options: ImportOptions,
  ) {
    this.apply = options.mode === 'apply'
    this.batchId = options.batchId ?? 'dry-run'
  }

  log(line: string): void {
    this.options.log?.(line)
  }

  wants(team: string): boolean {
    return !this.options.teams || this.options.teams.includes(team)
  }

  count(team: string, what: string, by = 1): void {
    const t = this.perTeam.get(team) ?? {}
    t[what] = (t[what] ?? 0) + by
    this.perTeam.set(team, t)
  }

  /**
   * Every reference of every kind, read once before anything is written. Nothing here may query
   * the database later: a lookup outside an open transaction would wait on it for ever.
   */
  async preload(): Promise<void> {
    let rows: { kind: string; source_id: string; target_id: string; hash: string }[] = []
    try {
      rows = await this.db.query(
        'SELECT kind, source_id, target_id, hash FROM import_refs WHERE source = $1',
        [SOURCE],
      )
    } catch {
      // A dry run against a database that has no import tables yet: nothing was imported before.
      if (this.apply)
        throw new Error('The database has no import tables. Run the migrations first.')
    }
    for (const r of rows) {
      let map = this.refs.get(r.kind)
      if (!map) this.refs.set(r.kind, (map = new Map()))
      map.set(r.source_id, { target_id: r.target_id, hash: r.hash })
    }
  }

  async kind(kind: string): Promise<Map<string, RefRow>> {
    let map = this.refs.get(kind)
    if (!map) this.refs.set(kind, (map = new Map()))
    return map
  }

  /** Our row ID for a bundle record, if it has been (or, in a dry run, would be) imported. */
  async idOf(kind: string, sourceId: string): Promise<string | undefined> {
    return (
      (await this.kind(kind)).get(sourceId)?.target_id ?? this.dryIds.get(`${kind}:${sourceId}`)
    )
  }

  /**
   * Create the record, update it, or leave it alone, by its stable ID and a hash of what we
   * would store. This is what makes a second run of the same bundle change nothing.
   */
  async upsert(
    tx: Queryable,
    kind: string,
    sourceId: string,
    content: unknown,
    ops: { create: () => Promise<string>; update: (id: string) => Promise<void> },
    meta?: unknown,
  ): Promise<string> {
    const map = await this.kind(kind)
    const have = map.get(sourceId)
    const hash = digest(content)
    const tally = this.report.tally(kind)
    if (!have) {
      tally.created += 1
      if (!this.apply) {
        const id = `dry:${kind}:${sourceId}`
        this.dryIds.set(`${kind}:${sourceId}`, id)
        return id
      }
      const id = await ops.create()
      await tx.query(
        `INSERT INTO import_refs (source, kind, source_id, target_id, hash, meta, created_batch, last_batch)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $7)`,
        [SOURCE, kind, sourceId, id, hash, meta === undefined ? null : json(meta), this.batchId],
      )
      map.set(sourceId, { target_id: id, hash })
      return id
    }
    if (have.hash === hash) {
      tally.unchanged += 1
      return have.target_id
    }
    tally.updated += 1
    if (this.apply) {
      await ops.update(have.target_id)
      await tx.query(
        `UPDATE import_refs SET hash = $4, meta = $5::jsonb, last_batch = $6
         WHERE source = $1 AND kind = $2 AND source_id = $3`,
        [SOURCE, kind, sourceId, hash, meta === undefined ? null : json(meta), this.batchId],
      )
      have.hash = hash
    }
    return have.target_id
  }

  /** Work through records a chunk at a time; a real run saves each chunk as one transaction. */
  async chunks<T>(
    items: AsyncIterable<T> | Iterable<T>,
    size: number,
    each: (tx: Queryable, item: T) => Promise<void>,
  ): Promise<void> {
    let chunk: T[] = []
    const flush = async () => {
      if (chunk.length === 0) return
      const batch = chunk
      chunk = []
      if (this.apply)
        await this.db.transaction(async (tx) => {
          for (const item of batch) await each(tx, item)
        })
      else for (const item of batch) await each(this.db, item)
    }
    for await (const item of items) {
      chunk.push(item)
      if (chunk.length >= size) await flush()
    }
    await flush()
  }

  async person(id: string | null | undefined, context: string): Promise<string | null> {
    if (!id) return null
    const ours = await this.idOf('person', id)
    if (!ours) this.report.finding('unknown_person', context)
    return ours ?? null
  }

  async system(): Promise<string> {
    return (await this.idOf('person', SYSTEM_PERSON)) ?? `dry:person:${SYSTEM_PERSON}`
  }
}

/* ---------------------------------------------------------------- manifest */

async function checkManifest(run: Run): Promise<BundleManifest> {
  const manifest = await readJson<BundleManifest>(run.source, 'manifest.json')
  if (String(manifest.schemaVersion) !== '1')
    throw new Error(
      `This importer reads bundle schema version 1, not ${String(manifest.schemaVersion)}`,
    )
  for (const [name, expected] of Object.entries(manifest.files ?? {})) {
    let actual: string
    try {
      actual = await run.source.sha256(name)
    } catch {
      actual = 'missing'
    }
    if (actual !== expected) run.report.finding('manifest_hash_mismatch', name)
  }
  run.report.notes['bundle'] = {
    schemaVersion: manifest.schemaVersion,
    builtAt: manifest.builtAt ?? null,
  }
  return manifest
}

/* -------------------------------------------------------------------- scan */

/** Read every ticket once, before anything is written: what exists, and what would block. */
async function scan(run: Run, projects: BundleProject[]): Promise<void> {
  const byKey = new Map(projects.map((p) => [p.key, p]))
  const orgs = new Map<string, Set<string>>()
  for await (const t of records<BundleTicket>(run.source, 'tickets.jsonl')) {
    if (!byKey.has(t.project) || !t.key.startsWith(`${t.project}-`)) {
      run.report.finding('ticket_in_wrong_project', t.key)
      continue
    }
    if (!run.wants(t.project)) continue
    if (run.tickets.has(t.key)) {
      run.report.finding('duplicate_ticket_key', t.key)
      continue
    }
    run.tickets.set(t.key, {
      team: t.project,
      parent: t.parent ?? null,
      status: t.status,
      links: t.links ?? [],
      expected: t.expected ?? {},
    })
    run.count(t.project, 'tickets')
    run.report.seen('priority', t.priority ?? '(none)')
    run.report.seen('type', t.type)
    for (const l of t.links ?? []) run.report.seen('link relation', l.relation)
    if (t.org?.trim()) {
      const set = orgs.get(t.project) ?? new Set<string>()
      set.add(t.org.trim())
      orgs.set(t.project, set)
    }
  }

  const overrides = run.options.overrides ?? NO_OVERRIDES
  const skip = run.options.skipFields ?? []
  const libraryKeys = await run.db
    .query<{ key: string }>('SELECT key FROM field_defs WHERE team_id IS NULL')
    .then(
      (rows) => rows.map((r) => r.key),
      () => [] as string[],
    )
  for (const project of projects) {
    if (!run.wants(project.key)) continue
    const stages = planStages(project, overrides)
    const taken = new Set<string>(['priority', ...libraryKeys])
    const fields: FieldPlan[] = []
    const add = (name: string, type: FieldType, options: string[]) => {
      let key = slug(name)
      while (taken.has(key)) key = `${key.slice(0, 37)}_2`
      taken.add(key)
      fields.push({ name, key, label: name.trim().slice(0, 60), type, options })
    }
    for (const f of project.customFields) {
      if (skip.some((s) => sameName(s, f.name))) {
        run.report.finding('field_left_out', `${project.key}:${f.name.trim()}`)
        continue
      }
      const type = fieldType(f.type)
      if (!type) {
        run.report.finding('unknown_field_type', `${project.key}:${f.name.trim()}`)
        continue
      }
      const options = type === 'pick_one' ? [...(f.options ?? [])] : []
      if (options.length > 100)
        run.report.finding('too_many_options', `${project.key}:${f.name.trim()}`)
      add(f.name, type, options)
    }
    const org = orgs.get(project.key)
    if (org && org.size > 0)
      add(
        'Organisation',
        org.size <= 100 ? 'pick_one' : 'short_text',
        org.size <= 100 ? [...org].sort() : [],
      )
    if (fields.length > 25) run.report.finding('more_than_25_team_fields', project.key)
    run.plans.set(project.key, { project, stages, fields })
    run.report.notes[`stages ${project.key}`] = stages.map(
      (s) => `${s.name} (${s.type}${s.outcome ? ', ' + s.outcome : ''})`,
    )
    run.report.notes[`fields ${project.key}`] = fields.map(
      (f) => `${f.label} [${f.type}]${f.options.length ? ' ' + f.options.length + ' options' : ''}`,
    )
  }

  for (const [key, t] of run.tickets) {
    const plan = run.plans.get(t.team)
    if (!plan?.stages.some((s) => sameName(s.name, t.status)))
      run.report.finding('unknown_status', key)
  }

  // Keys and teams that already exist and were not created by an earlier import.
  const teamRefs = await run.kind('team')
  const itemRefs = await run.kind('item')
  let teams: { id: string; key: string }[] = []
  let items: { key: string }[] = []
  try {
    teams = await run.db.query('SELECT id, key FROM teams')
    items = await run.db.query('SELECT key FROM work_items')
  } catch {
    // No tables yet: nothing can clash.
  }
  for (const team of teams) {
    const plan = run.plans.get(team.key)
    if (!plan || teamRefs.has(team.key)) continue
    // A team made by hand with the same key. If nothing has been done in it yet, the import
    // takes it over; if anything has, that work must not be mixed with imported items.
    const [used] = await run.db.query(
      `SELECT 1 FROM work_items WHERE team_id = $1
       UNION ALL SELECT 1 FROM field_defs WHERE team_id = $1
       UNION ALL SELECT 1 FROM intake_forms WHERE team_id = $1 LIMIT 1`,
      [team.id],
    )
    if (used || team.id !== team.key) run.report.finding('team_exists', team.key)
    else {
      plan.adopt = true
      run.report.finding('team_adopted', team.key)
    }
  }
  for (const item of items)
    if (run.tickets.has(item.key) && !itemRefs.has(item.key))
      run.report.finding('item_key_taken', item.key)

  // When each ticket last changed status: the start of its current stage pass.
  for await (const h of records<BundleHistory>(run.source, 'history.jsonl')) {
    if (!run.tickets.has(h.ticketKey)) continue
    if (!h.changes?.some((c) => c.field?.trim().toLowerCase() === 'status')) continue
    const at = isoTime(h.at)
    const have = run.lastStatusChange.get(h.ticketKey)
    if (at && (!have || at > have)) run.lastStatusChange.set(h.ticketKey, at)
  }
}

/* ------------------------------------------------------ teams, stages, fields */

async function writeTeams(run: Run): Promise<void> {
  for (const [key, plan] of run.plans) {
    const write = async (tx: Queryable) => {
      await run.upsert(
        tx,
        'team',
        key,
        { name: plan.project.name },
        {
          create: async () => {
            if (plan.adopt) {
              // An empty team made by hand: keep its name and members, replace its stages.
              for (const table of [
                'stage_transitions',
                'stage_required_fields',
                'stage_steps',
                'code_rules',
              ])
                await tx.query(`DELETE FROM ${table} WHERE team_id = $1`, [key])
            } else
              await tx.query('INSERT INTO teams (id, key, name) VALUES ($1, $1, $2)', [
                key,
                plan.project.name,
              ])
            // A new team arrives with the default stages; these teams bring their own.
            await tx.query('DELETE FROM stages WHERE team_id = $1', [key])
            return key
          },
          update: async (id) => {
            await tx.query('UPDATE teams SET name = $2 WHERE id = $1', [id, plan.project.name])
          },
        },
        plan.adopt ? { adopted: true } : undefined,
      )
      for (const s of plan.stages) {
        const row = [key, s.key, s.name, s.category, s.position, s.type, s.outcome]
        await run.upsert(tx, 'stage', `${key}/${s.key}`, row, {
          create: async () => {
            await tx.query(
              `INSERT INTO stages (team_id, key, name, category, position, stage_type, done_outcome)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              row,
            )
            return `${key}/${s.key}`
          },
          update: async () => {
            await tx.query(
              `UPDATE stages SET name = $3, category = $4, position = $5, stage_type = $6, done_outcome = $7
               WHERE team_id = $1 AND key = $2`,
              row,
            )
          },
        })
      }
      let position = 0
      for (const f of plan.fields) {
        position += 1
        const content = { key: f.key, label: f.label, type: f.type, options: f.options, position }
        await run.upsert(tx, 'field', `${key}/${f.key}`, content, {
          create: async () => {
            const id = randomUUID()
            await tx.query(
              `INSERT INTO field_defs (id, team_id, key, label, type, options, position)
               VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
              [id, key, f.key, f.label, f.type, json(f.options), position],
            )
            return id
          },
          update: async (id) => {
            await tx.query(
              'UPDATE field_defs SET label = $2, type = $3, options = $4::jsonb, position = $5 WHERE id = $1',
              [id, f.label, f.type, json(f.options), position],
            )
          },
        })
      }
    }
    if (run.apply) await run.db.transaction(write)
    else await write(run.db)
  }
}

/* ------------------------------------------------------------------ people */

async function writePeople(run: Run): Promise<void> {
  const people = await readJson<BundlePerson[]>(run.source, 'people.json')
  const all: BundlePerson[] = [
    { id: SYSTEM_PERSON, displayName: 'Jira import', former: false, group: null },
    ...people,
  ]
  await run.chunks(all, 200, async (tx, p) => {
    const name = p.displayName?.trim() || 'Unknown person'
    const content = { name, former: p.former === true, group: p.group ?? null }
    await run.upsert(tx, 'person', p.id, content, {
      create: async () => {
        const id = randomUUID()
        // No email and no sign-in identity: a placeholder can never sign in or be invited.
        await tx.query(
          `INSERT INTO users (id, name, org_role, kind, former, source_group)
           VALUES ($1, $2, 'viewer', 'placeholder', $3, $4)`,
          [id, name, content.former, content.group],
        )
        return id
      },
      update: async (id) => {
        await tx.query(
          "UPDATE users SET name = $2, former = $3, source_group = $4 WHERE id = $1 AND kind = 'placeholder'",
          [id, name, content.former, content.group],
        )
      },
    })
  })
}

/* ----------------------------------------------------------------- tickets */

async function writeTickets(run: Run): Promise<void> {
  const liveKeys = new Set(run.tickets.keys())
  await run.chunks(records<BundleTicket>(run.source, 'tickets.jsonl'), 100, async (tx, t) => {
    const scanned = run.tickets.get(t.key)
    const plan = scanned && run.plans.get(scanned.team)
    if (!scanned || !plan) return
    const stage = plan.stages.find((s) => sameName(s.name, t.status))
    if (!stage) return // already reported as unknown_status
    const created = isoTime(t.created)
    if (!created) {
      run.report.finding('ticket_without_created_time', t.key)
      run.report.tally('item').skipped += 1
      return
    }
    const updated = isoTime(t.updated) ?? created
    const resolved = isoTime(t.resolved)

    let title = (t.summary ?? '').trim()
    if (!title) {
      title = '(no title)'
      run.report.finding('ticket_without_title', t.key)
    }
    if (title.length > 200) run.report.finding('title_over_200', t.key)

    const kind = kindOf(t.type ?? '')
    if (!kind.known) run.report.finding('unknown_type', t.key)
    const priority = priorityOf(t.priority)
    if (!priority.known) run.report.finding('unknown_priority', t.key)

    let description = wikiToText(t.descriptionWiki)
    if (description.length > DESCRIPTION_LIMIT) {
      description = description.slice(0, DESCRIPTION_LIMIT)
      run.report.finding('description_shortened', t.key)
    } else if (description.length > 20_000) run.report.finding('description_over_20000', t.key)

    const fields: Record<string, unknown> = { priority: priority.value }
    for (const [name, raw] of Object.entries(t.customFields ?? {})) {
      const def = plan.fields.find((f) => sameName(f.name, name))
      if (!def) {
        if (!(run.options.skipFields ?? []).some((s) => sameName(s, name)))
          run.report.finding('custom_field_not_defined', `${t.key}:${name.trim()}`)
        continue
      }
      const value = fieldValue(def.type, raw)
      if (!value) continue
      if (!value.ok)
        run.report.finding(
          def.type === 'link' ? 'link_field_holds_text' : 'field_value_kept_as_text',
          `${t.key}:${def.label}`,
        )
      if (def.type === 'pick_one' && !def.options.includes(String(value.value)))
        run.report.finding('option_not_listed', `${t.key}:${def.label}`)
      fields[def.key] = value.value
    }
    if (t.org?.trim()) {
      const def = plan.fields.find((f) => f.name === 'Organisation')
      if (def) fields[def.key] = t.org.trim()
    }

    const assignee = await run.person(t.assigneeId, t.key)
    const creator = await run.person(t.creatorId, t.key)
    const reporter = await run.person(t.reporterId, t.key)
    const imported = {
      source: SOURCE,
      type: t.type ?? null,
      priority: t.priority ?? null,
      resolution: t.resolution ?? null,
      resolved,
      statusInJira: t.statusInJira ?? null,
      reporterId: reporter,
      watchers: t.watchers ?? null,
      parentNotImported: t.parentNotImported ?? null,
    }
    if (t.parentNotImported) run.report.finding('parent_not_imported', t.key)
    const labels = (t.labels ?? []).map((l) => l.trim()).filter(Boolean)
    const due = t.due && /^\d{4}-\d{2}-\d{2}/.test(t.due) ? t.due.slice(0, 10) : null
    const row = [
      t.key,
      kind.kind,
      title,
      stage.key,
      stage.category,
      scanned.team,
      assignee,
      creator,
      created,
      updated,
      json(fields),
      due,
      labels,
      description || null,
      t.descriptionWiki ?? null,
      json(imported),
    ]
    const itemId = await run.upsert(tx, 'item', t.key, row, {
      create: async () => {
        const id = randomUUID()
        await tx.query(
          `INSERT INTO work_items (id, key, kind, title, status_id, status_category, team_id, assignee_id,
             created_by, created_at, updated_at, fields, due_on, labels, description, description_source, imported)
           VALUES ($17, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16::jsonb)`,
          [...row, id],
        )
        return id
      },
      update: async (id) => {
        await tx.query(
          `UPDATE work_items SET kind = $2, title = $3, status_id = $4, status_category = $5, assignee_id = $7,
             created_by = $8, created_at = $9, updated_at = $10, fields = $11::jsonb, due_on = $12, labels = $13,
             description = $14, description_source = $15, imported = $16::jsonb
           WHERE id = $17 AND key = $1 AND team_id = $6`,
          [...row, id],
        )
      },
    })

    // One stage pass: the stay in the current stage, so "done on" is the original date.
    const entered =
      (stage.type === 'done' ? resolved : null) ?? run.lastStatusChange.get(t.key) ?? created
    await run.upsert(tx, 'pass', t.key, [stage.key, assignee, entered], {
      create: async () => {
        const [pass] = await tx.query<{ seq: string }>(
          'INSERT INTO stage_history (item_id, stage_key, owner_id, entered_at) VALUES ($1, $2, $3, $4) RETURNING seq',
          [itemId, stage.key, assignee, entered],
        )
        return String(pass!.seq)
      },
      update: async (seq) => {
        await tx.query(
          'UPDATE stage_history SET stage_key = $2, owner_id = $3, entered_at = $4 WHERE seq = $1',
          [seq, stage.key, assignee, entered],
        )
      },
    })

    for (const former of t.formerKeys ?? []) {
      const alias = former.trim().toUpperCase()
      if (!alias || alias === t.key) continue
      if (liveKeys.has(alias)) {
        run.report.finding('former_key_is_a_live_key', t.key)
        continue
      }
      const save = async () => {
        await tx.query(
          'INSERT INTO item_key_aliases (key, item_id) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET item_id = $2',
          [alias, itemId],
        )
        return alias
      }
      await run.upsert(tx, 'alias', alias, [alias, t.key], {
        create: save,
        update: async () => void (await save()),
      })
    }

    const ub = t.external?.userback
    if (ub && ub.id !== undefined && ub.id !== null && String(ub.id).trim()) {
      const ref = [
        String(ub.id),
        ub.url ?? null,
        ub.status ?? null,
        ub.present ?? null,
        ub.matchedBy ?? null,
      ]
      const save = async () => {
        await tx.query(
          `INSERT INTO item_external_refs (item_id, system, external_id, url, status, present, matched_by)
           VALUES ($1, 'userback', $2, $3, $4, $5, $6)
           ON CONFLICT (item_id, system) DO UPDATE SET external_id = $2, url = $3, status = $4, present = $5, matched_by = $6`,
          [itemId, ...ref],
        )
        return `${itemId}/userback`
      }
      await run.upsert(tx, 'extref', `${t.key}/userback`, ref, {
        create: save,
        update: async () => void (await save()),
      })
    }
  })
}

/* --------------------------------------------------------- parents and links */

async function writeParentsAndLinks(run: Run): Promise<void> {
  const system = await run.system()
  const pairs: { key: string; parent: string }[] = []
  for (const [key, t] of run.tickets) {
    if (!t.parent) continue
    const parent = run.tickets.get(t.parent)
    if (!parent || parent.team !== t.team) {
      run.report.finding('parent_missing', key)
      continue
    }
    // Sub-items are one level deep (data-model rule 7).
    if (parent.parent) {
      run.report.finding('parent_is_itself_a_sub_item', key)
      continue
    }
    pairs.push({ key, parent: t.parent })
  }
  await run.chunks(pairs, 200, async (tx, p) => {
    const child = await run.idOf('item', p.key)
    const parent = await run.idOf('item', p.parent)
    if (!child || !parent) return
    const set = async () => {
      await tx.query('UPDATE work_items SET parent_id = $2 WHERE id = $1', [child, parent])
      return child
    }
    await run.upsert(tx, 'parent', p.key, [p.parent], {
      create: set,
      update: async () => void (await set()),
    })
  })

  const links = new Map<
    string,
    { from: string; to: string; kind: string; relation: string | null }
  >()
  for (const [key, t] of run.tickets) {
    for (const l of t.links) {
      if (!run.tickets.has(l.key)) {
        run.report.finding('link_target_not_imported', key)
        continue
      }
      if (l.key === key) continue
      const m = linkOf(l.relation)
      if (!m.known) run.report.finding('link_relation_kept_as_related', key)
      let [from, to] = m.reverse ? [l.key, key] : [key, l.key]
      // "Relates to" has no direction: store it once, whichever ticket it was read from.
      if (m.kind === 'relates_to' && from > to) [from, to] = [to, from]
      const id = `${from}|${to}|${m.kind}`
      if (!links.has(id))
        links.set(id, { from, to, kind: m.kind, relation: m.known ? null : l.relation.trim() })
    }
  }
  await run.chunks(links, 200, async (tx, [id, l]) => {
    const from = await run.idOf('item', l.from)
    const to = await run.idOf('item', l.to)
    if (!from || !to) return
    await run.upsert(tx, 'link', id, [l.kind, l.relation], {
      create: async () => {
        const rowId = randomUUID()
        const [row] = await tx.query<{ id: string }>(
          `INSERT INTO item_links (id, from_id, to_id, kind, created_by, source_relation)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (from_id, to_id, kind) DO UPDATE SET source_relation = EXCLUDED.source_relation
           RETURNING id`,
          [rowId, from, to, l.kind, system, l.relation],
        )
        return row!.id
      },
      update: async (rowId) => {
        await tx.query('UPDATE item_links SET source_relation = $2 WHERE id = $1', [
          rowId,
          l.relation,
        ])
      },
    })
  })
}

/* ---------------------------------------------------------------- comments */

async function writeComments(run: Run): Promise<void> {
  const system = await run.system()
  await run.chunks(records<BundleComment>(run.source, 'comments.jsonl'), 200, async (tx, c) => {
    const ticket = run.tickets.get(c.ticketKey)
    if (!ticket) {
      if (!run.options.teams) run.report.finding('comment_without_ticket', c.id)
      return
    }
    const item = await run.idOf('item', c.ticketKey)
    const created = isoTime(c.created)
    if (!item || !created) {
      run.report.finding('comment_skipped', c.id)
      run.report.tally('comment').skipped += 1
      return
    }
    run.count(ticket.team, c.restored ? 'restored comments' : 'comments')
    const author = (await run.person(c.authorId, c.id)) ?? system
    const text = wikiToText(c.bodyWiki)
    const body = c.restored ? `(Restored comment)\n\n${text}` : text
    if (body.length > 20_000) run.report.finding('comment_over_20000', c.id)
    const edited = isoTime(c.edited)
    const row = [item, author, body, c.bodyWiki ?? null, created, edited]
    await run.upsert(
      tx,
      'comment',
      c.id,
      row,
      {
        create: async () => {
          const [made] = await tx.query<{ id: string }>(
            `INSERT INTO comments (item_id, author_id, body, body_source, created_at, edited_at)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            row,
          )
          return String(made!.id)
        },
        update: async (id) => {
          await tx.query(
            'UPDATE comments SET author_id = $2, body = $3, body_source = $4, created_at = $5, edited_at = $6 WHERE id = $1',
            [id, author, body, c.bodyWiki ?? null, created, edited],
          )
        },
      },
      { editedById: c.editedById ?? null, restoredAt: c.restoredAt ?? null },
    )
  })
}

/* ----------------------------------------------------- history and worklogs */

async function writeHistory(run: Run): Promise<void> {
  await run.chunks(records<BundleHistory>(run.source, 'history.jsonl'), 200, async (tx, h) => {
    const ticket = run.tickets.get(h.ticketKey)
    if (!ticket) {
      if (!run.options.teams) run.report.finding('history_without_ticket', h.id)
      return
    }
    const item = await run.idOf('item', h.ticketKey)
    const at = isoTime(h.at)
    if (!item || !at) {
      run.report.finding('history_skipped', h.id)
      return
    }
    run.count(ticket.team, 'history entries')
    const actor = await run.person(h.authorId, h.id)
    let n = 0
    for (const change of h.changes ?? []) {
      n += 1
      run.count(ticket.team, 'history changes')
      const field = (change.field ?? '').trim().slice(0, 60) || 'field'
      const row = [item, at, actor, field, json(change.from ?? null), json(change.to ?? null)]
      await run.upsert(tx, 'event', `${h.id}#${n}`, row, {
        create: async () => {
          const [made] = await tx.query<{ seq: string }>(
            `INSERT INTO item_events (item_id, at, actor_id, field, before, after, source)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, '${SOURCE}') RETURNING seq`,
            row,
          )
          return String(made!.seq)
        },
        update: async (seq) => {
          await tx.query(
            'UPDATE item_events SET at = $2, actor_id = $3, field = $4, before = $5::jsonb, after = $6::jsonb WHERE seq = $1',
            [seq, at, actor, field, row[4], row[5]],
          )
        },
      })
    }
  })

  await run.chunks(records<BundleWorklog>(run.source, 'worklogs.jsonl'), 200, async (tx, w) => {
    const ticket = run.tickets.get(w.ticketKey)
    if (!ticket) {
      if (!run.options.teams) run.report.finding('worklog_without_ticket', w.id)
      return
    }
    const item = await run.idOf('item', w.ticketKey)
    const started = isoTime(w.started)
    if (!item || !started || !Number.isFinite(w.seconds) || w.seconds < 0) {
      run.report.finding('worklog_skipped', w.id)
      return
    }
    run.count(ticket.team, 'worklogs')
    const author = await run.person(w.authorId, w.id)
    const time = minutesOf(w.seconds)
    if (!time.exact) run.report.finding('worklog_rounded_to_minutes', w.id)
    const note = wikiToText(w.comment) || null
    const row = [item, author, started, time.minutes, note]
    await run.upsert(tx, 'worklog', w.id, row, {
      create: async () => {
        const id = randomUUID()
        await tx.query(
          'INSERT INTO item_worklogs (id, item_id, author_id, started_at, minutes, note) VALUES ($6, $1, $2, $3, $4, $5)',
          [...row, id],
        )
        return id
      },
      update: async (id) => {
        await tx.query(
          'UPDATE item_worklogs SET author_id = $2, started_at = $3, minutes = $4, note = $5 WHERE id = $6 AND item_id = $1',
          [...row, id],
        )
      },
    })
  })
}

/* ------------------------------------------------------------- attachments */

async function writeAttachments(run: Run): Promise<void> {
  const system = await run.system()
  if (run.apply && !run.options.files)
    throw new Error('A real run needs a file store for attachments')
  await run.chunks(
    records<BundleAttachment>(run.source, 'attachments.jsonl'),
    20,
    async (tx, a) => {
      const sourceId = String(a.id)
      const ticket = run.tickets.get(a.ticketKey)
      if (!ticket) {
        if (!run.options.teams) run.report.finding('attachment_without_ticket', sourceId)
        return
      }
      run.count(ticket.team, 'attachments')
      const item = await run.idOf('item', a.ticketKey)
      const created = isoTime(a.created)
      const file = a.file ?? sourceId
      const size = await run.source.fileSize(file)
      const skip = (code: string) => {
        run.report.finding(code, sourceId)
        run.report.tally('attachment').skipped += 1
      }
      if (!item || !created) return skip('attachment_skipped')
      if (size === null) return skip('attachment_file_missing')
      if (size === 0) return skip('attachment_file_empty')
      if (size !== a.bytes) return skip('attachment_size_differs')
      if (size > UPLOAD_LIMIT) run.report.finding('attachment_over_25_mb', sourceId)
      const name = shortName(a.name ?? '')
      if (name !== (a.name ?? '').trim()) run.report.finding('attachment_name_shortened', sourceId)
      const type = a.mime?.trim() || 'application/octet-stream'
      const author = (await run.person(a.authorId, sourceId)) ?? system
      // The key is built here, from IDs we trust, plus a name with path characters removed.
      const safe = [...name]
        .map((ch) => (ch < ' ' || '\\/:*?"<>|'.includes(ch) ? '_' : ch))
        .join('')
      const storageKey = `import/${SOURCE}/${ticket.team}/${a.ticketKey}/${sourceId.replace(/[^\w.-]/g, '_')}/${safe}`
      const row = [item, name, type, size, storageKey, author, created]
      const store = async () => {
        const files = run.options.files!
        const at = run.source.location?.(file)
        // A bundle already in cloud storage is copied there; the bytes never pass through here.
        if (at && files.copyFrom) return files.copyFrom(at, storageKey, type)
        const bytes = await run.source.fileBytes(file)
        if (!bytes || bytes.length !== size)
          throw new Error(`attachment ${sourceId} could not be read`)
        await files.put(storageKey, bytes, type)
      }
      await run.upsert(tx, 'attachment', sourceId, row, {
        create: async () => {
          await store()
          const id = `${SOURCE}-${sourceId.replace(/[^\w.-]/g, '_')}`
          await tx.query(
            `INSERT INTO attachments (id, item_id, name, content_type, size_bytes, storage_key, uploaded_by, created_at)
           VALUES ($8, $1, $2, $3, $4, $5, $6, $7)`,
            [...row, id],
          )
          return id
        },
        update: async (id) => {
          await store()
          await tx.query(
            `UPDATE attachments SET name = $2, content_type = $3, size_bytes = $4, storage_key = $5,
             uploaded_by = $6, created_at = $7 WHERE id = $8 AND item_id = $1`,
            [...row, id],
          )
        },
      })
    },
  )
}

/* ----------------------------------------------------------------- the run */

export async function runImport(
  db: Db,
  source: BundleSource,
  options: ImportOptions,
): Promise<Report> {
  if (options.mode === 'apply' && !options.batchId) throw new Error('A real run needs a batch ID')
  const run = new Run(db, source, options)
  const report = run.report
  report.notes['mode'] = options.mode
  report.notes['batch'] = run.batchId

  await run.preload()
  const manifest = await checkManifest(run)
  const projects = await readJson<BundleProject[]>(source, 'projects.json')
  run.log('reading tickets')
  await scan(run, projects)

  const blocked = report.findings.some((f) => BLOCKING.has(f.code))
  if (blocked && run.apply) throw new ImportBlocked(report)

  if (run.apply)
    await db.query(
      `INSERT INTO import_batches (id, source, mode, bundle) VALUES ($1, $2, 'apply', $3::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [run.batchId, SOURCE, json(report.notes['bundle'])],
    )

  run.log('teams, stages and fields')
  await writeTeams(run)
  run.log('people')
  await writePeople(run)
  run.log('tickets')
  await writeTickets(run)
  run.log('parents and links')
  await writeParentsAndLinks(run)
  run.log('comments')
  await writeComments(run)
  run.log('history and worklogs')
  await writeHistory(run)
  run.log('attachments')
  await writeAttachments(run)

  // Key counters, last: the next new item gets a number above every imported one.
  if (run.apply)
    for (const [key, plan] of run.plans)
      await db.query('UPDATE teams SET item_seq = GREATEST(item_seq, $2) WHERE id = $1', [
        key,
        Math.max(0, (plan.project.nextNumber ?? 1) - 1),
      ])

  // What the bundle held, against what its manifest says it holds.
  const read = Object.fromEntries(run.perTeam)
  report.notes['read from the bundle'] = read
  for (const [team, expected] of Object.entries(manifest.projects ?? {})) {
    if (!run.wants(team)) continue
    for (const [what, n] of Object.entries(expected))
      if ((read[team]?.[what] ?? 0) !== n)
        report.finding('manifest_count_differs', `${team}: ${what}`)
  }

  if (run.apply)
    await db.query(
      'UPDATE import_batches SET counts = $2::jsonb, finished_at = now() WHERE id = $1',
      [run.batchId, json(Object.fromEntries(report.tallies))],
    )
  report.notes['ok'] = !blocked
  return report
}

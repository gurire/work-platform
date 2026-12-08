/**
 * The acceptance checks of the import brief, run against the database after an import
 * (docs/import-plan.md, section 6). Read-only. Reports keys and counts, never ticket text.
 */
import type { Db } from '../db/db.js'
import type { FileStore } from '../files.js'
import {
  readJson,
  records,
  type BundleManifest,
  type BundleProject,
  type BundleSource,
  type BundleTicket,
} from './bundle.js'
import { sameName } from './map.js'
import { Report } from './report.js'
import { SOURCE } from './run.js'

export interface VerifyOptions {
  teams?: string[]
  /** Also read every stored attachment and compare its size. Slow on a large import. */
  files?: FileStore
}

export async function verifyImport(
  db: Db,
  source: BundleSource,
  options: VerifyOptions = {},
): Promise<Report> {
  const report = new Report()
  const manifest = await readJson<BundleManifest>(source, 'manifest.json')
  const projects = await readJson<BundleProject[]>(source, 'projects.json')
  const wants = (team: string) => !options.teams || options.teams.includes(team)
  const differs = (what: string, expected: number, actual: number) => {
    if (expected !== actual)
      report.finding('count_differs', `${what}: expected ${expected}, found ${actual}`)
  }

  const perTeam = async (kind: string, sql: string) =>
    new Map(
      (await db.query<{ team: string; n: number }>(sql, [SOURCE, kind])).map((r) => [r.team, r.n]),
    )
  const items = await perTeam(
    'item',
    `SELECT w.team_id AS team, count(*)::int AS n FROM import_refs r JOIN work_items w ON w.id = r.target_id
     WHERE r.source = $1 AND r.kind = $2 AND w.deleted_at IS NULL GROUP BY 1`,
  )
  const comments = await perTeam(
    'comment',
    `SELECT w.team_id AS team, count(*)::int AS n FROM import_refs r JOIN comments c ON c.id::text = r.target_id
     JOIN work_items w ON w.id = c.item_id WHERE r.source = $1 AND r.kind = $2 GROUP BY 1`,
  )
  const events = await perTeam(
    'event',
    `SELECT w.team_id AS team, count(*)::int AS n FROM import_refs r JOIN item_events e ON e.seq::text = r.target_id
     JOIN work_items w ON w.id = e.item_id WHERE r.source = $1 AND r.kind = $2 GROUP BY 1`,
  )
  const worklogs = await perTeam(
    'worklog',
    `SELECT w.team_id AS team, count(*)::int AS n FROM import_refs r JOIN item_worklogs l ON l.id = r.target_id
     JOIN work_items w ON w.id = l.item_id WHERE r.source = $1 AND r.kind = $2 GROUP BY 1`,
  )
  const attachments = await perTeam(
    'attachment',
    `SELECT w.team_id AS team, count(*)::int AS n FROM import_refs r JOIN attachments a ON a.id = r.target_id
     JOIN work_items w ON w.id = a.item_id WHERE r.source = $1 AND r.kind = $2 GROUP BY 1`,
  )
  const found: Record<string, Record<string, number>> = {}
  for (const [team, expected] of Object.entries(manifest.projects ?? {})) {
    if (!wants(team)) continue
    found[team] = {
      tickets: items.get(team) ?? 0,
      comments: comments.get(team) ?? 0,
      'history changes': events.get(team) ?? 0,
      worklogs: worklogs.get(team) ?? 0,
      attachments: attachments.get(team) ?? 0,
    }
    differs(`${team} tickets`, expected['tickets'] ?? 0, found[team]['tickets']!)
    differs(
      `${team} comments`,
      (expected['comments'] ?? 0) + (expected['restored comments'] ?? 0),
      found[team]['comments']!,
    )
    differs(
      `${team} history changes`,
      expected['history changes'] ?? 0,
      found[team]['history changes']!,
    )
    differs(`${team} worklogs`, expected['worklogs'] ?? 0, found[team]['worklogs']!)
    differs(`${team} attachments`, expected['attachments'] ?? 0, found[team]['attachments']!)
  }
  report.notes['found in the database'] = found

  // Status counts per team, against the bundle's workflow.
  const byStage = await db.query<{ team: string; name: string; n: number }>(
    `SELECT w.team_id AS team, s.name, count(*)::int AS n FROM import_refs r
     JOIN work_items w ON w.id = r.target_id JOIN stages s ON s.team_id = w.team_id AND s.key = w.status_id
     WHERE r.source = $1 AND r.kind = 'item' AND w.deleted_at IS NULL GROUP BY 1, 2`,
    [SOURCE],
  )
  for (const project of projects) {
    if (!wants(project.key)) continue
    for (const w of project.workflow) {
      const n = byStage.find((s) => s.team === project.key && sameName(s.name, w.status))?.n ?? 0
      differs(`${project.key} in ${w.status.trim()}`, w.tickets, n)
    }
    const [team] = await db.query<{ item_seq: number }>(
      'SELECT item_seq FROM teams WHERE id = $1',
      [project.key],
    )
    if (!team || team.item_seq < project.nextNumber - 1)
      report.finding('key_counter_too_low', project.key)
  }

  // Per ticket: comments and attachments as the source counted them, parent, former keys.
  const rows = await db.query<{
    key: string
    parent: string | null
    comments: number
    attachments: number
  }>(
    `SELECT w.key, p.key AS parent,
       (SELECT count(*)::int FROM comments c WHERE c.item_id = w.id AND c.body_source IS NOT NULL
          AND c.body NOT LIKE '(Restored comment)%') AS comments,
       (SELECT count(*)::int FROM attachments a WHERE a.item_id = w.id AND a.id LIKE '${SOURCE}-%') AS attachments
     FROM import_refs r JOIN work_items w ON w.id = r.target_id LEFT JOIN work_items p ON p.id = w.parent_id
     WHERE r.source = $1 AND r.kind = 'item'`,
    [SOURCE],
  )
  const inDb = new Map(rows.map((r) => [r.key, r]))
  const aliases = new Map(
    (
      await db.query<{ key: string; item: string }>(
        'SELECT a.key, w.key AS item FROM item_key_aliases a JOIN work_items w ON w.id = a.item_id',
      )
    ).map((r) => [r.key, r.item]),
  )
  for await (const t of records<BundleTicket>(source, 'tickets.jsonl')) {
    if (!wants(t.project)) continue
    const row = inDb.get(t.key)
    if (!row) {
      report.finding('ticket_missing', t.key)
      continue
    }
    if (t.expected?.comments !== undefined && t.expected.comments !== row.comments)
      report.finding('ticket_comment_count_differs', t.key)
    if (t.expected?.attachments !== undefined && t.expected.attachments !== row.attachments)
      report.finding('ticket_attachment_count_differs', t.key)
    if ((t.parent ?? null) !== row.parent) report.finding('ticket_parent_differs', t.key)
    for (const former of t.formerKeys ?? [])
      if (aliases.get(former.trim().toUpperCase()) !== t.key)
        report.finding('former_key_does_not_resolve', t.key)
  }
  for (const key of manifest.skippedMarkedForDeletion ?? [])
    if (inDb.has(key)) report.finding('deleted_ticket_was_imported', key)

  // Nothing was sent to anyone, and no placeholder can sign in.
  const [inbox] = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM inbox i JOIN import_refs r ON r.target_id = i.item_id
     WHERE r.source = $1 AND r.kind = 'item'`,
    [SOURCE],
  )
  if ((inbox?.n ?? 0) > 0) report.finding('inbox_entries_on_imported_items', String(inbox!.n))
  const [canSignIn] = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM users WHERE kind = 'placeholder' AND (email IS NOT NULL OR auth_subject IS NOT NULL)",
  )
  if ((canSignIn?.n ?? 0) > 0) report.finding('placeholder_with_sign_in', String(canSignIn!.n))

  if (options.files) {
    const stored = await db.query<{ id: string; storage_key: string; size_bytes: number }>(
      `SELECT a.id, a.storage_key, a.size_bytes FROM import_refs r JOIN attachments a ON a.id = r.target_id
       WHERE r.source = $1 AND r.kind = 'attachment'`,
      [SOURCE],
    )
    for (const a of stored) {
      // Ask the store for the size where it can tell; otherwise read the file back.
      const size = options.files.size
        ? await options.files.size(a.storage_key)
        : ((await options.files.get(a.storage_key))?.length ?? null)
      if (size === null) report.finding('stored_file_missing', a.id)
      else if (size !== a.size_bytes) report.finding('stored_file_size_differs', a.id)
    }
    report.notes['stored files checked'] = stored.length
  }
  report.notes['ok'] = report.findings.length === 0
  return report
}

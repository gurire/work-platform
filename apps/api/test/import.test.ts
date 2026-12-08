/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped rows */
// The importer (docs/import-plan.md), against a made-up bundle. No real data is used here.
import { appendFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPgliteDb, type Db } from '../src/db/db.js'
import { migrate } from '../src/db/migrations.js'
import { memoryFileStore, type FileStore } from '../src/files.js'
import { folderBundle } from '../src/import/bundle.js'
import {
  fieldValue,
  linkOf,
  minutesOf,
  planStages,
  priorityOf,
  shortName,
  slug,
  type StageOverrides,
} from '../src/import/map.js'
import { removeBatch, RemoveBlocked } from '../src/import/remove.js'
import { ImportBlocked, runImport, type ImportOptions } from '../src/import/run.js'
import { verifyImport } from '../src/import/verify.js'
import { wikiToText } from '../src/import/wiki.js'
import { writeFakeBundle, type FakeBundle } from './import/fake-bundle.js'

const OVERRIDES: StageOverrides = {
  types: { FB2: { build: { type: 'doing' }, dropped: { type: 'done', outcome: 'cancelled' } } },
  extra: { FA: [{ name: 'Working', type: 'doing', after: 'Parked' }] },
}
const options = (over: Partial<ImportOptions>): ImportOptions => ({
  mode: 'dry-run',
  overrides: OVERRIDES,
  skipFields: ['secret note'],
  ...over,
})
const iso = (value: unknown) => new Date(value as string).toISOString()

let db: Db
let files: FileStore
let bundle: FakeBundle
const count = async (sql: string, params: unknown[] = []) =>
  (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, params))[0]!.n

beforeAll(async () => {
  db = await createPgliteDb()
  await migrate(db)
  files = memoryFileStore()
  bundle = writeFakeBundle()
})

afterAll(async () => {
  await db.close()
  rmSync(bundle.dir, { recursive: true, force: true })
})

describe('mapping rules', () => {
  it('turns names into keys and fits values to field types', () => {
    expect(slug('Source URL (Latest Year)')).toBe('source_url_latest_year')
    expect(slug(' 2nd Thing ')).toBe('f_2nd_thing')
    expect(fieldValue('number', '5468.0')).toEqual({ value: 5468, ok: true })
    expect(fieldValue('link', 'see the book')).toEqual({ value: 'see the book', ok: false })
    expect(fieldValue('short_text', 'None')).toBeNull()
    expect(shortName('a'.repeat(300) + '.pdf')).toHaveLength(200)
    expect(shortName('a'.repeat(300) + '.pdf').endsWith('.pdf')).toBe(true)
  })

  it('maps priorities, links and logged time', () => {
    expect(priorityOf('Highest')).toEqual({ value: 4, known: true })
    expect(priorityOf(null)).toEqual({ value: 0, known: true })
    expect(priorityOf('Whenever').known).toBe(false)
    expect(linkOf('is blocked by')).toEqual({ kind: 'blocks', reverse: true, known: true })
    expect(linkOf('clones')).toEqual({ kind: 'relates_to', reverse: false, known: false })
    expect(minutesOf(5400)).toEqual({ minutes: 90, exact: true })
    expect(minutesOf(95)).toEqual({ minutes: 2, exact: false })
    expect(minutesOf(90)).toEqual({ minutes: 2, exact: false })
    expect(minutesOf(30)).toEqual({ minutes: 0, exact: false })
  })

  it('plans stages from the workflow and the owner’s choices', () => {
    const stages = planStages(
      {
        key: 'FB2',
        name: 'x',
        nextNumber: 1,
        customFields: [],
        workflow: [
          { status: 'Study', category: 'todo', order: 1, tickets: 0 },
          { status: 'Build', category: 'todo', order: 2, tickets: 0 },
          { status: 'Dropped', category: 'todo', order: 3, tickets: 0 },
        ],
      },
      OVERRIDES,
    )
    expect(stages.map((s) => [s.key, s.type, s.outcome, s.category])).toEqual([
      ['study', 'waiting', null, 'todo'],
      ['build', 'doing', null, 'in_progress'],
      ['dropped', 'done', 'cancelled', 'cancelled'],
    ])
  })
})

describe('wiki markup', () => {
  it('converts the common markup and keeps code as it is', () => {
    const text = wikiToText(
      'h2. Title\n* one\n** two\n# first\n*bold* and {{mono}}\n[site|https://example.test/x] [https://example.test/y]\n{code:java}a *b* c{code}\n||H1||H2||\n|c1|c2|\n!shot.png|thumbnail!',
    )
    expect(text).toContain('## Title')
    expect(text).toContain('- one\n  - two')
    expect(text).toContain('1. first')
    expect(text).toContain('**bold** and `mono`')
    expect(text).toContain('[site](https://example.test/x) https://example.test/y')
    expect(text).toContain('```\na *b* c\n```')
    expect(text).toContain('H1 | H2\nc1 | c2')
    expect(text).toContain('(image: shot.png)')
  })

  it('makes mentions plain names and cleans export leftovers', () => {
    expect(wikiToText('Ask [~accountid:5b10ac8d82e05b22cc7d4ef5] or [~someone] today')).toBe(
      'Ask Former user or someone today',
    )
    expect(wikiToText('line_x000D_\r\n[+https://example.test/z+|https://example.test/z]')).toBe(
      'line\nhttps://example.test/z',
    )
    expect(wikiToText(null)).toBe('')
  })
})

describe('the import', () => {
  it('a dry run reports what it would do and writes nothing', async () => {
    const before = await count('work_items')
    const report = await runImport(db, folderBundle(bundle.dir), options({ mode: 'dry-run' }))
    expect(report.tally('item').created).toBe(8)
    expect(report.tally('person').created).toBe(4)
    expect(report.has('manifest_count_differs')).toBe(false)
    expect(await count('work_items')).toBe(before)
    expect(await count('import_refs')).toBe(0)
    expect(await count("users WHERE kind = 'placeholder'")).toBe(0)
    // A report names records, never their text or the people in them.
    expect(JSON.stringify(report)).not.toContain('Invented')
    expect(JSON.stringify(report)).not.toContain('Ann Example')
  })

  it('a real run needs a batch ID', async () => {
    await expect(
      runImport(db, folderBundle(bundle.dir), options({ mode: 'apply', files })),
    ).rejects.toThrow(/batch/)
  })

  it('imports teams, stages and fields as planned', async () => {
    const report = await runImport(
      db,
      folderBundle(bundle.dir),
      options({ mode: 'apply', batchId: 'test-1', files }),
    )
    expect(report.tally('item').created).toBe(8)
    const stages = await db.query<any>(
      "SELECT team_id, name, stage_type, done_outcome FROM stages WHERE team_id IN ('FA', 'FB2') ORDER BY team_id, position",
    )
    expect(
      stages.map((s) => `${s.team_id}:${s.name}:${s.stage_type}:${s.done_outcome ?? '-'}`),
    ).toEqual([
      'FA:Parked:waiting:-',
      'FA:Working:doing:-',
      'FA:Testing:doing:-',
      'FA:Closed:done:completed',
      'FB2:Study:waiting:-',
      'FB2:Build:doing:-',
      'FB2:Signed off:done:completed',
      'FB2:Dropped:done:cancelled',
    ])
    const fields = await db.query<any>(
      "SELECT team_id, key, type FROM field_defs WHERE team_id IN ('FA', 'FB2') ORDER BY team_id, position",
    )
    expect(fields.map((f) => `${f.team_id}:${f.key}:${f.type}`)).toEqual([
      'FA:severity:pick_one',
      'FA:start_date:date',
      'FA:organisation:pick_one',
      'FB2:catalogue_id:short_text',
      'FB2:source_code:number',
      'FB2:source_url_latest_year:link',
      'FB2:sector:pick_one',
      // "source" is a library field, so the team's own field gets another key.
      'FB2:source_2:short_text',
    ])
    expect(report.has('field_left_out')).toBe(true)
    const [fb2] = await db.query<any>("SELECT item_seq FROM teams WHERE id = 'FB2'")
    expect(fb2.item_seq).toBe(904)
  })

  it('keeps keys, dates, people and field values', async () => {
    const [a] = await db.query<any>(
      `SELECT w.*, u.name AS owner, u.kind AS owner_kind, u.email AS owner_email FROM work_items w
       LEFT JOIN users u ON u.id = w.assignee_id WHERE w.key = 'FA-1'`,
    )
    expect(a.kind).toBe('epic')
    expect(a.status_id).toBe('testing')
    expect(a.status_category).toBe('in_progress')
    expect(iso(a.created_at)).toBe('2024-03-01T09:00:00.000Z')
    expect(iso(a.updated_at)).toBe('2024-03-05T10:30:00.000Z')
    expect(a.owner).toBe('Ann Example')
    expect(a.owner_kind).toBe('placeholder')
    expect(a.owner_email).toBeNull()
    expect(a.fields).toMatchObject({
      priority: 4,
      severity: 'Level 1',
      start_date: '2024-03-02',
      organisation: 'Example Org',
    })
    expect(a.fields.secret_note).toBeUndefined()
    expect(a.labels).toEqual(['alpha', 'beta'])
    expect(a.description).toContain('## Heading')
    expect(a.description_source).toContain('h2. Heading')
    expect(a.imported).toMatchObject({
      source: 'jira',
      type: 'Epic',
      priority: 'Highest',
      statusInJira: 'Review',
    })

    const [b] = await db.query<any>("SELECT fields FROM work_items WHERE key = 'FB2-901'")
    expect(b.fields).toMatchObject({
      catalogue_id: 'CAT-1',
      source_code: 5468,
      source_url_latest_year: 'https://example.test/data/2024.pdf#page=3',
      sector: 'Rivers',
      source_2: 'A made-up yearbook',
    })
    const [c] = await db.query<any>("SELECT fields FROM work_items WHERE key = 'FB2-902'")
    expect(c.fields.source_url_latest_year).toBe('see the printed volume')
  })

  it('starts the current stage pass at the original time', async () => {
    const passes = await db.query<any>(
      `SELECT w.key, h.entered_at FROM stage_history h JOIN work_items w ON w.id = h.item_id
       WHERE w.key IN ('FA-1', 'FA-2', 'FA-40') ORDER BY w.key`,
    )
    expect(passes.map((p) => [p.key, iso(p.entered_at)])).toEqual([
      ['FA-1', '2024-03-04T15:45:00.000Z'], // last status change in its history
      ['FA-2', '2024-03-20T12:00:00.000Z'], // resolved
      ['FA-40', '2024-03-01T09:00:00.000Z'], // created
    ])
  })

  it('sets parents, former keys and links once each', async () => {
    const [sub] = await db.query<any>(
      "SELECT p.key AS parent FROM work_items w JOIN work_items p ON p.id = w.parent_id WHERE w.key = 'FB2-901'",
    )
    expect(sub.parent).toBe('FB2-900')
    const [alias] = await db.query<any>(
      "SELECT w.key FROM item_key_aliases a JOIN work_items w ON w.id = a.item_id WHERE a.key = 'FOLD-902'",
    )
    expect(alias.key).toBe('FB2-902')
    const links = await db.query<any>(
      `SELECT f.key AS a, t.key AS b, l.kind, l.source_relation FROM item_links l
       JOIN work_items f ON f.id = l.from_id JOIN work_items t ON t.id = l.to_id ORDER BY 1, 2, 3`,
    )
    expect(links.map((l) => `${l.a}>${l.b}:${l.kind}:${l.source_relation ?? '-'}`)).toEqual([
      'FA-1>FA-2:blocks:-',
      'FA-1>FA-2:relates_to:clones',
      'FA-1>FA-3:relates_to:-',
    ])
    const [x] = await db.query<any>(
      "SELECT x.* FROM item_external_refs x JOIN work_items w ON w.id = x.item_id WHERE w.key = 'FA-1'",
    )
    expect(x).toMatchObject({
      system: 'userback',
      external_id: '777001',
      status: 'Resolved',
      present: true,
    })
  })

  it('imports comments, history, time and files with their authors and times', async () => {
    const comments = await db.query<any>(
      `SELECT c.body, c.body_source, c.created_at, c.edited_at, u.name FROM comments c
       JOIN users u ON u.id = c.author_id JOIN work_items w ON w.id = c.item_id
       WHERE w.key = 'FA-1' ORDER BY c.created_at`,
    )
    expect(comments).toHaveLength(3)
    expect(comments[0].body).toBe('First **made-up** comment.')
    expect(comments[0].body_source).toBe('First *made-up* comment.')
    expect(comments[1].name).toBe('Jira import') // its author is not in people.json
    expect(iso(comments[1].edited_at)).toBe('2024-03-03T11:00:00.000Z')
    expect(comments[2].body.startsWith('(Restored comment)')).toBe(true)

    const events = await db.query<any>(
      `SELECT e.field, e.before, e.after, e.at, e.source FROM item_events e JOIN work_items w ON w.id = e.item_id
       WHERE w.key = 'FA-1' ORDER BY e.at, e.seq`,
    )
    expect(events.map((e) => [e.field, e.before, e.after, e.source])).toEqual([
      ['status', 'Parked', 'Testing', 'jira'],
      ['assignee', null, 'Ann Example', 'jira'],
      ['status', 'Testing', 'Review', 'jira'],
    ])
    expect(iso(events[0].at)).toBe('2024-03-02T09:30:00.000Z')

    const logs = await db.query<any>('SELECT minutes FROM item_worklogs ORDER BY started_at')
    expect(logs.map((l) => l.minutes)).toEqual([90, 2])

    const stored = await db.query<any>(
      "SELECT * FROM attachments WHERE id LIKE 'jira-%' ORDER BY id",
    )
    expect(stored.map((a) => a.id)).toEqual(['jira-50001', 'jira-50002'])
    expect(stored[1].storage_key).toBe('import/jira/FA/FA-1/50002/notes_of_a meeting.docx')
    expect(stored[1].name).toBe('notes/of:a meeting.docx')
    expect((await files.get(stored[0].storage_key))?.toString()).toBe('made-up picture bytes')
  })

  it('reports the problems it met, by record and never by content', async () => {
    const report = await runImport(db, folderBundle(bundle.dir), options({ mode: 'dry-run' }))
    const codes = Object.fromEntries(report.findings.map((f) => [f.code, f.ids]))
    expect(codes['parent_not_imported']).toEqual(['FA-40'])
    expect(codes['link_field_holds_text']).toEqual(['FB2-902:Source URL (Latest Year)'])
    expect(codes['option_not_listed']).toEqual(['FB2-902:Sector'])
    expect(codes['link_target_not_imported']).toEqual(['FA-1'])
    expect(codes['unknown_priority']).toEqual(['FA-40'])
    expect(codes['unknown_person']).toEqual(['FA-1/c2'])
    expect(codes['worklog_rounded_to_minutes']).toEqual(['FA-2/w2'])
  })

  it('sends nothing to anyone and lets no placeholder sign in', async () => {
    expect(await count('inbox')).toBe(0)
    expect(await count("users WHERE kind = 'placeholder'")).toBe(4)
    expect(
      await count(
        "users WHERE kind = 'placeholder' AND (email IS NOT NULL OR auth_subject IS NOT NULL)",
      ),
    ).toBe(0)
  })

  it('running the same bundle again changes nothing', async () => {
    const snapshot = async () => ({
      items: await count('work_items'),
      comments: await count('comments'),
      events: await count('item_events'),
      refs: await count('import_refs'),
      passes: await count('stage_history'),
    })
    const before = await snapshot()
    const report = await runImport(
      db,
      folderBundle(bundle.dir),
      options({ mode: 'apply', batchId: 'test-2', files }),
    )
    for (const [, tally] of report.tallies) {
      expect(tally.created).toBe(0)
      expect(tally.updated).toBe(0)
    }
    expect(await snapshot()).toEqual(before)
  })

  it('passes the acceptance checks', async () => {
    const report = await verifyImport(db, folderBundle(bundle.dir), { files })
    expect(report.findings).toEqual([])
  })

  it('refuses a bundle whose files do not match its manifest', async () => {
    const tampered = writeFakeBundle()
    appendFileSync(
      join(tampered.dir, 'comments.jsonl'),
      '{"id":"FA-1/c99","ticketKey":"FA-1","created":"2024-01-01T00:00:00Z"}\n',
    )
    await expect(
      runImport(
        db,
        folderBundle(tampered.dir),
        options({ mode: 'apply', batchId: 'test-3', files }),
      ),
    ).rejects.toBeInstanceOf(ImportBlocked)
    expect(await count("import_batches WHERE id = 'test-3'")).toBe(0)
    rmSync(tampered.dir, { recursive: true, force: true })
  })

  it('will not remove a batch whose items were changed since, unless forced', async () => {
    const [item] = await db.query<any>("SELECT id FROM work_items WHERE key = 'FA-2'")
    const [person] = await db.query<any>("SELECT id FROM users WHERE name = 'Ann Example'")
    await db.query('INSERT INTO comments (item_id, author_id, body) VALUES ($1, $2, $3)', [
      item.id,
      person.id,
      'written in the app',
    ])
    await expect(removeBatch(db, 'test-1')).rejects.toBeInstanceOf(RemoveBlocked)
    expect(await count("work_items WHERE team_id IN ('FA', 'FB2')")).toBe(8)
  })

  it('removes a batch and leaves nothing behind', async () => {
    await removeBatch(db, 'test-1', { force: true })
    expect(await count("work_items WHERE team_id IN ('FA', 'FB2')")).toBe(0)
    expect(await count("teams WHERE id IN ('FA', 'FB2')")).toBe(0)
    expect(await count("stages WHERE team_id IN ('FA', 'FB2')")).toBe(0)
    expect(await count("field_defs WHERE team_id IN ('FA', 'FB2')")).toBe(0)
    expect(await count('import_refs')).toBe(0)
    expect(await count("users WHERE kind = 'placeholder'")).toBe(0)
    expect(await count('item_key_aliases')).toBe(0)
    expect(await count('item_events')).toBe(0)
  })

  it('takes over an empty team with the same key, and keeps its name and members', async () => {
    await db.query("INSERT INTO teams (id, key, name) VALUES ('FA', 'FA', 'Already here')")
    await db.query(
      "INSERT INTO users (id, name, org_role) VALUES ('boss', 'Bea Boss', 'org_admin')",
    )
    await db.query(
      "INSERT INTO team_members (team_id, user_id, role) VALUES ('FA', 'boss', 'admin')",
    )
    const dry = await runImport(db, folderBundle(bundle.dir), options({ mode: 'dry-run' }))
    expect(Object.fromEntries(dry.findings.map((f) => [f.code, f.ids]))['team_adopted']).toEqual([
      'FA',
    ])
    expect(dry.summary()).toContain('! team_adopted: 1 (FA)')
    await runImport(
      db,
      folderBundle(bundle.dir),
      options({ mode: 'apply', batchId: 'test-4', files }),
    )
    const [team] = await db.query<any>("SELECT name FROM teams WHERE id = 'FA'")
    expect(team.name).toBe('Already here')
    expect(await count("team_members WHERE team_id = 'FA'")).toBe(1)
    expect(await count("work_items WHERE team_id = 'FA'")).toBe(4)
    const stages = await db.query<any>(
      "SELECT name FROM stages WHERE team_id = 'FA' ORDER BY position",
    )
    expect(stages.map((s) => s.name)).toEqual(['Parked', 'Working', 'Testing', 'Closed'])
    expect((await verifyImport(db, folderBundle(bundle.dir), { files })).findings).toEqual([])

    // Removing the batch takes the imported items away and leaves the team that was there.
    const removed = await removeBatch(db, 'test-4')
    expect(removed.has('team_kept_because_it_was_there_before')).toBe(true)
    expect(await count("work_items WHERE team_id IN ('FA', 'FB2')")).toBe(0)
    expect(await count("teams WHERE id = 'FA'")).toBe(1)
    expect(await count("teams WHERE id = 'FB2'")).toBe(0)
    expect(await count("team_members WHERE team_id = 'FA'")).toBe(1)
  })

  it('will not import into a team that already holds work', async () => {
    const [stage] = await db.query<any>(
      "SELECT key, category FROM stages WHERE team_id = 'FA' LIMIT 1",
    )
    await db.query(
      `INSERT INTO work_items (id, key, kind, title, status_id, status_category, team_id)
       VALUES ('own-1', 'FA-500', 'task', 'Made in the app', $1, $2, 'FA')`,
      [stage.key, stage.category],
    )
    await expect(
      runImport(db, folderBundle(bundle.dir), options({ mode: 'apply', batchId: 'test-5', files })),
    ).rejects.toBeInstanceOf(ImportBlocked)
    expect(await count("work_items WHERE team_id = 'FA'")).toBe(1)
  })
})

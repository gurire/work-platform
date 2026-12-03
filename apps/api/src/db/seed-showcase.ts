/**
 * Showcase sample data: enough generated content that every screen of the app has something on
 * it (recurring runs, request forms and triage, files, sub-items, reviews, every inbox kind,
 * the calendar and workload). Made-up names and numbers only, never real client data.
 *
 * Runs inside seedDevData's transaction, after the bulk sample. Most of it belongs to "Asha Rao"
 * (user-1, the org admin and the default development user), so her Home, Inbox and Requests
 * pages are full. File bytes are written by writeSampleFiles once the file store exists.
 */
import { deflateSync } from 'node:zlib'
import { itemFiltersToQuery, nextRunAfter, parseItemFilters, type ScheduleRule } from '@wm/shared'
import type { Queryable } from './db.js'
import type { FileStore } from '../files.js'

const ASHA = 'user-1'
const HOUR = 3_600_000
const DAY = 24 * HOUR

interface ShowcaseItem {
  readonly ref: string
  readonly team: string
  readonly title: string
  readonly stage: string
  readonly owner: string | null
  readonly kind?: string
  readonly priority?: number
  readonly dueIn?: number
  readonly estimate?: number
  readonly labels?: readonly string[]
  readonly project?: string
  readonly milestone?: string
  readonly parent?: string
  readonly description?: string
  /** How many days ago the item entered its current stage. */
  readonly inStageDays?: number
}

type PortalRow = readonly [string, string, string, string | null, number, number, number, string]

const PORTAL: readonly PortalRow[] = [
  ['WEB', 'Dataset page: download buttons', 'in_progress', 'user-6', 2, 6, 3, 'm2'],
  ['WEB', 'Dataset page: preview the first 20 rows', 'todo', 'user-10', 2, 9, 5, 'm2'],
  ['WEB', 'Search results page', 'in_review', 'user-2', 3, 3, 5, 'm2'],
  ['WEB', 'Cookie and privacy notice', 'done', 'user-6', 1, -8, 1, 'm1'],
  ['WEB', 'Feedback form on every page', 'backlog', null, 1, 25, 2, 'm3'],
  ['API', 'Search endpoint with filters', 'in_progress', 'user-7', 3, 5, 8, 'm2'],
  ['API', 'API keys: create and revoke', 'in_review', 'user-11', 3, 2, 5, 'm2'],
  ['API', 'Usage numbers per API key', 'todo', 'user-3', 1, 20, 3, 'm3'],
  ['API', 'Health endpoint for monitoring', 'done', 'user-11', 2, -12, 1, 'm1'],
  ['DATA', 'Featured datasets: write the summaries', 'enrichment', 'user-4', 2, 7, 3, 'm2'],
  ['DATA', 'Licence text for every dataset', 'validation', 'user-3', 2, 4, 2, 'm2'],
  ['ENG', 'Load test before launch', 'todo', 'user-5', 3, 14, 3, 'm2'],
]

const ITEMS: readonly ShowcaseItem[] = [
  // Asha's own work, across teams, with every kind of due date.
  {
    ref: 'rain',
    team: 'DATA',
    title: 'District rainfall dashboard: monthly refresh',
    stage: 'processing',
    owner: ASHA,
    priority: 3,
    dueIn: 3,
    estimate: 3,
    labels: ['monthly', 'dashboard'],
    project: 'census-refresh',
    milestone: 'census-refresh-m2',
    inStageDays: 2,
    description:
      'Refresh the district rainfall dashboard with the latest month.\n\nDone means: source files pulled, district joins re-run, 10 districts spot-checked against the source, and the dashboard republished.\n\nSource: the monthly rainfall bulletin (sample).',
  },
  {
    ref: 'rain-1',
    team: 'DATA',
    title: 'Pull the monthly source files',
    stage: 'published',
    owner: 'user-3',
    parent: 'rain',
    inStageDays: 4,
  },
  {
    ref: 'rain-2',
    team: 'DATA',
    title: 'Re-run the district joins',
    stage: 'processing',
    owner: 'user-3',
    parent: 'rain',
    dueIn: 1,
    inStageDays: 1,
  },
  {
    ref: 'rain-3',
    team: 'DATA',
    title: 'Spot-check 10 districts against the source',
    stage: 'analysis',
    owner: 'user-4',
    parent: 'rain',
    dueIn: 2,
  },
  {
    ref: 'deck',
    team: 'OPS',
    title: 'Weekly operations review deck',
    stage: 'in_progress',
    owner: ASHA,
    priority: 2,
    dueIn: 0,
    estimate: 2,
    labels: ['weekly'],
    inStageDays: 8,
    description:
      'Every Monday: collect the numbers from each team lead, update the deck and share it before the 11:00 review.',
  },
  {
    ref: 'home',
    team: 'WEB',
    title: 'Portal home page: search box and featured datasets',
    stage: 'in_review',
    owner: ASHA,
    priority: 3,
    dueIn: 4,
    estimate: 5,
    labels: ['portal'],
    project: 'portal-launch',
    milestone: 'portal-launch-m2',
    inStageDays: 1,
    description:
      'A single search box at the top, then six featured datasets chosen by the data team.\n\nOut of scope: personalised suggestions.',
  },
  {
    ref: 'rate',
    team: 'API',
    title: 'Rate limits for the public data API',
    stage: 'in_progress',
    owner: ASHA,
    priority: 4,
    dueIn: -2,
    estimate: 5,
    labels: ['portal', 'security'],
    project: 'portal-launch',
    milestone: 'portal-launch-m2',
    inStageDays: 6,
    description: '100 requests a minute per key, with a clear error and a Retry-After header.',
  },
  {
    ref: 'zeros',
    team: 'ENG',
    title: 'CSV export drops leading zeros in district codes',
    stage: 'in_progress',
    owner: ASHA,
    kind: 'bug',
    priority: 3,
    dueIn: 0,
    estimate: 2,
    labels: ['bug'],
    inStageDays: 1,
    description:
      'District code 0412 comes out as 412 when the export is opened in Excel. Keep codes as text.',
  },
  {
    ref: 'venue',
    team: 'OPS',
    title: 'Book venue and catering for the annual summit',
    stage: 'todo',
    owner: ASHA,
    priority: 2,
    dueIn: 5,
    estimate: 3,
    project: 'summit',
    milestone: 'summit-m1',
    inStageDays: 3,
  },
  {
    ref: 'venue-1',
    team: 'OPS',
    title: 'Shortlist three venues',
    stage: 'done',
    owner: 'user-8',
    parent: 'venue',
    inStageDays: 2,
  },
  {
    ref: 'venue-2',
    team: 'OPS',
    title: 'Get catering quotes',
    stage: 'in_progress',
    owner: 'user-8',
    parent: 'venue',
    dueIn: 2,
  },
  {
    ref: 'venue-3',
    team: 'OPS',
    title: 'Confirm projector and sound setup',
    stage: 'todo',
    owner: 'user-4',
    parent: 'venue',
    dueIn: 4,
  },
  {
    ref: 'village',
    team: 'DATA',
    title: 'Village directory: 2026 update',
    stage: 'client_review',
    owner: ASHA,
    priority: 2,
    dueIn: 1,
    estimate: 5,
    project: 'census-refresh',
    milestone: 'census-refresh-m1',
    inStageDays: 2,
  },
  {
    ref: 'a11y',
    team: 'WEB',
    title: 'Accessibility pass on dataset pages',
    stage: 'backlog',
    owner: ASHA,
    priority: 1,
    estimate: 3,
    labels: ['portal'],
    project: 'portal-launch',
    milestone: 'portal-launch-m3',
  },
  {
    ref: 'backup',
    team: 'ENG',
    title: 'Check the nightly database backups',
    stage: 'todo',
    owner: ASHA,
    priority: 2,
    dueIn: 12,
    estimate: 1,
    labels: ['ops'],
  },
  {
    ref: 'v1',
    team: 'API',
    title: 'Retire the v1 download endpoint',
    stage: 'done',
    owner: ASHA,
    estimate: 2,
    project: 'portal-launch',
    milestone: 'portal-launch-m1',
    inStageDays: 6,
  },
  {
    ref: 'cleaning',
    team: 'OPS',
    title: 'Renew the cleaning services contract',
    stage: 'cancelled',
    owner: ASHA,
    inStageDays: 9,
    description: 'Cancelled: the building now provides cleaning as part of the lease.',
  },
  {
    ref: 'dq',
    team: 'DATA',
    title: 'Daily data quality check',
    stage: 'published',
    owner: ASHA,
    labels: ['daily'],
    inStageDays: 1,
    description:
      'Each morning: row counts, empty columns and duplicate keys across the published tables. Raise an item for anything odd.',
  },
  // A reviewer's view: Asha is asked to review an ENG change.
  {
    ref: 'login',
    team: 'ENG',
    title: 'Sign-in page: clearer error when the code expires',
    stage: 'in_review',
    owner: 'user-9',
    priority: 2,
    dueIn: 2,
    estimate: 2,
    inStageDays: 1,
  },
  // The rest of the portal launch project, owned by others, so its board and table are full.
  ...PORTAL.map(([team, title, stage, owner, priority, dueIn, estimate, m], i) => ({
    ref: `portal-${i + 1}`,
    team,
    title,
    stage,
    owner,
    priority,
    dueIn,
    estimate,
    labels: ['portal'],
    project: 'portal-launch',
    milestone: `portal-launch-${m}`,
    inStageDays: (i * 3) % 11,
  })),
  // The office move: a finished, archived project.
  {
    ref: 'move-1',
    team: 'OPS',
    title: 'Pack and label the second floor',
    stage: 'done',
    owner: 'user-8',
    project: 'office-move',
    inStageDays: 70,
  },
  {
    ref: 'move-2',
    team: 'OPS',
    title: 'Set up desks and network in the new office',
    stage: 'done',
    owner: 'user-4',
    project: 'office-move',
    inStageDays: 65,
  },
]

/** How many work items the showcase adds (tests count them). */
export const SHOWCASE_ITEM_COUNT = ITEMS.length

interface Recurring {
  readonly ref: string
  readonly rule: ScheduleRule
  readonly startStage: string
  readonly doneStage: string
  readonly cancelStage: string
  /** Past runs: days ago it started, days it took, how it ended. */
  readonly past: readonly (readonly [number, number, 'completed' | 'cancelled'])[]
  /** A run is open now: the item's current stage pass belongs to it. */
  readonly open: boolean
  /** The next start came while a run was still open, so it waits for that run. */
  readonly pending?: boolean
}

const RECURRING: readonly Recurring[] = [
  {
    ref: 'rain',
    rule: { kind: 'monthly', day: 'first_working' },
    startStage: 'analysis',
    doneStage: 'published',
    cancelStage: 'dropped',
    past: [
      [85, 6, 'completed'],
      [55, 5, 'completed'],
      [24, 7, 'completed'],
    ],
    open: true,
  },
  {
    ref: 'deck',
    rule: { kind: 'weekly', weekdays: [1], time: '09:00' },
    startStage: 'todo',
    doneStage: 'done',
    cancelStage: 'cancelled',
    past: [
      [43, 1, 'completed'],
      [36, 1, 'completed'],
      [29, 1, 'cancelled'],
      [22, 1, 'completed'],
      [15, 2, 'completed'],
    ],
    open: true,
    pending: true,
  },
  {
    ref: 'dq',
    rule: { kind: 'daily', time: '08:30' },
    startStage: 'analysis',
    doneStage: 'published',
    cancelStage: 'dropped',
    past: [
      [7, 0.2, 'completed'],
      [6, 0.2, 'completed'],
      [5, 0.3, 'completed'],
      [4, 0.2, 'completed'],
      [3, 0.2, 'completed'],
      [2, 0.4, 'completed'],
      [1, 0.2, 'completed'],
    ],
    open: false,
  },
]

interface SampleFile {
  readonly id: string
  readonly ref: string
  readonly name: string
  readonly type: string
  readonly daysAgo: number
  readonly by: string
  readonly bytes: () => Buffer
}

/** Sample files: the bytes are generated, so nothing real is stored. */
export const SAMPLE_FILES: readonly SampleFile[] = [
  {
    id: 'sample-file-1',
    ref: 'rain',
    name: 'district-rainfall-sample.csv',
    type: 'text/csv',
    daysAgo: 2,
    by: 'user-3',
    bytes: () =>
      Buffer.from(
        'district_code,district,month,rainfall_mm\n' +
          Array.from(
            { length: 12 },
            (_, i) =>
              `0${410 + i},District ${String.fromCharCode(65 + i)},2026-10,${(42 + i * 7.5).toFixed(1)}`,
          ).join('\n') +
          '\n',
      ),
  },
  {
    id: 'sample-file-2',
    ref: 'rain',
    name: 'rainfall-trend.png',
    type: 'image/png',
    daysAgo: 1,
    by: ASHA,
    bytes: () => samplePng(),
  },
  {
    id: 'sample-file-3',
    ref: 'rain',
    name: 'refresh-checklist.txt',
    type: 'text/plain',
    daysAgo: 5,
    by: 'user-7',
    bytes: () =>
      Buffer.from(
        'Monthly refresh checklist (sample)\n\n1. Pull the source files\n2. Re-run the district joins\n3. Spot-check 10 districts\n4. Republish the dashboard\n',
      ),
  },
  {
    id: 'sample-file-4',
    ref: 'venue',
    name: 'venue-shortlist.csv',
    type: 'text/csv',
    daysAgo: 3,
    by: 'user-8',
    bytes: () =>
      Buffer.from(
        'venue,capacity,quote_inr\nHall A (sample),250,180000\nHall B (sample),300,215000\nHall C (sample),200,150000\n',
      ),
  },
  {
    id: 'sample-file-5',
    ref: 'home',
    name: 'home-page-sketch.png',
    type: 'image/png',
    daysAgo: 2,
    by: 'user-6',
    bytes: () => samplePng(),
  },
]

/** Adds the showcase. Does nothing when the bulk sample's teams are missing (small test seeds). */
export async function seedShowcase(db: Queryable, now = Date.now()): Promise<void> {
  const teams = new Set((await db.query<{ id: string }>('SELECT id FROM teams')).map((t) => t.id))
  if (!['DATA', 'WEB', 'API', 'OPS', 'ENG'].every((t) => teams.has(t))) return
  const [done] = await db.query("SELECT 1 FROM projects WHERE id = 'portal-launch'")
  if (done) return

  // In review is a real review stage on the software and ops teams: changes requested send the
  // item back to In progress, and it needs an approved round to move on.
  await db.query(`UPDATE stages SET review_send_back_to = 'in_progress'
    WHERE key = 'in_review' AND team_id IN ('ENG', 'WEB', 'API', 'OPS')`)
  // Asha's Home shows the curated items below, not a share of the random bulk sample.
  await db.query(
    `UPDATE work_items SET assignee_id = 'user-' || (2 + seq % 10)
    WHERE assignee_id = $1`,
    [ASHA],
  )
  await db.query(
    `UPDATE stage_history h SET owner_id = w.assignee_id FROM work_items w
    WHERE h.item_id = w.id AND h.owner_id = $1`,
    [ASHA],
  )
  await seedProjects(db)
  const ids = await seedItems(db, now)
  await seedRuns(db, ids, now)
  await seedReviews(db, ids, now)
  await seedComments(db, ids, now)
  await seedRequests(db, ids, now)
  await seedFiles(db, ids, now)
  await seedFields(db)
  await seedCommitments(db, ids, now)
  await seedActivity(db, ids, now)
  await seedLinksAndViews(db, ids)
  await seedInbox(db, ids, now)
}

async function seedProjects(db: Queryable): Promise<void> {
  // Real-sounding milestone names for the existing sample projects.
  await db.query(`UPDATE milestones m SET name = v.name FROM (VALUES
      ('census-refresh-m1', '2025 tables published'), ('census-refresh-m2', 'District dashboards'),
      ('field-app-m1', 'Offline mode beta'), ('field-app-m2', 'Store release'),
      ('summit-m1', 'Venue and speakers confirmed'), ('summit-m2', 'Summit day')
    ) AS v(id, name) WHERE m.id = v.id`)
  await db.query(
    `INSERT INTO projects (id, name, colour, owner_id, starts_on, ends_on) VALUES
       ('portal-launch', 'Open data portal launch', 4, $1, current_date - 40, current_date + 50)`,
    [ASHA],
  )
  await db.query(`INSERT INTO milestones (id, project_id, name, due_on, position, done_on) VALUES
      ('portal-launch-m1', 'portal-launch', 'Beta for pilot teams', current_date - 7, 1, current_date - 6),
      ('portal-launch-m2', 'portal-launch', 'Public launch', current_date + 21, 2, NULL),
      ('portal-launch-m3', 'portal-launch', 'Post-launch fixes', current_date + 50, 3, NULL)`)
  // A finished project, archived, so the archived state shows somewhere.
  await db.query(`INSERT INTO projects (id, name, colour, owner_id, starts_on, ends_on, archived_at) VALUES
      ('office-move', 'Office move', 6, 'user-4', current_date - 120, current_date - 60, now() - interval '50 days')`)
}

async function seedItems(db: Queryable, now: number): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  const stages = await db.query<{ team_id: string; key: string; category: string }>(
    'SELECT team_id, key, category FROM stages ORDER BY team_id, position',
  )
  const lastNumber = new Map<string, number>()
  for (const row of await db.query<{ team_id: string; n: number }>(
    `SELECT team_id, COALESCE(max(substring(key FROM '[0-9]+$')::int), 0)::int AS n
     FROM work_items GROUP BY team_id`,
  ))
    lastNumber.set(row.team_id, Number(row.n))

  for (const item of ITEMS) {
    const stage = stages.find((s) => s.team_id === item.team && s.key === item.stage)
    if (!stage) throw new Error(`showcase: no stage ${item.team}/${item.stage}`)
    const n = (lastNumber.get(item.team) ?? 0) + 1
    lastNumber.set(item.team, n)
    const id = `show-${item.ref}`
    ids.set(item.ref, id)
    const entered = new Date(now - (item.inStageDays ?? 0) * DAY - HOUR)
    const created = new Date(entered.getTime() - 5 * DAY)
    await db.query(
      `INSERT INTO work_items (id, key, kind, title, status_id, status_category, team_id, assignee_id,
         created_by, fields, project_id, milestone_id, due_on, estimate, labels, parent_id,
         description, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12,
         CASE WHEN $13::int IS NULL THEN NULL ELSE current_date + $13::int END,
         $14, $15, $16, $17, $18, $19)`,
      [
        id,
        `${item.team}-${n}`,
        item.kind ?? (item.parent ? 'task' : 'deliverable'),
        item.title,
        item.stage,
        stage.category,
        item.team,
        item.owner,
        item.owner ?? ASHA,
        JSON.stringify({ priority: item.priority ?? 0 }),
        item.project ?? null,
        item.milestone ?? null,
        item.dueIn ?? null,
        item.estimate ?? null,
        item.labels ?? [],
        item.parent ? (ids.get(item.parent) ?? null) : null,
        item.description ?? null,
        created,
        entered,
      ],
    )
    // Where it started, then where it is now.
    const first = stages.find((s) => s.team_id === item.team)
    if (first && first.key !== item.stage)
      await db.query(
        'INSERT INTO stage_history (item_id, stage_key, owner_id, entered_at, left_at) VALUES ($1, $2, $3, $4, $5)',
        [id, first.key, item.owner, created, entered],
      )
    await db.query(
      'INSERT INTO stage_history (item_id, stage_key, owner_id, entered_at, moved_by) VALUES ($1, $2, $3, $4, $5)',
      [id, item.stage, item.owner, entered, item.owner],
    )
  }
  for (const [teamId, n] of lastNumber)
    await db.query('UPDATE teams SET item_seq = GREATEST(item_seq, $2) WHERE id = $1', [teamId, n])
  return ids
}

async function seedRuns(db: Queryable, ids: Map<string, string>, now: number): Promise<void> {
  for (const r of RECURRING) {
    const itemId = ids.get(r.ref)
    if (!itemId) continue
    const [item] = await db.query<{ assignee_id: string | null }>(
      'SELECT assignee_id FROM work_items WHERE id = $1',
      [itemId],
    )
    const owner = item?.assignee_id ?? null
    // The seeded stage passes are older than the runs: move them to before the first run.
    const firstAgo = r.past[0]?.[0] ?? 3
    await db.query(
      `UPDATE stage_history SET entered_at = $2, left_at = $3
       WHERE item_id = $1 AND left_at IS NOT NULL`,
      [itemId, new Date(now - (firstAgo + 6) * DAY), new Date(now - (firstAgo + 1) * DAY)],
    )
    const inStage = ITEMS.find((i) => i.ref === r.ref)?.inStageDays ?? 0
    const currentEntered = new Date(now - inStage * DAY - HOUR)
    const openStart = new Date(currentEntered.getTime() - 3 * DAY)
    let number = 0
    for (const [ago, took, outcome] of r.past) {
      number++
      const started = new Date(now - ago * DAY)
      const ended = new Date(started.getTime() + took * DAY)
      await db.query(
        `INSERT INTO item_runs (item_id, number, started_at, started_by, start_stage, ended_at, outcome, field_values)
         VALUES ($1, $2, $3, 'schedule', $4, $5, $6, $7::jsonb)`,
        [itemId, number, started, r.startStage, ended, outcome, JSON.stringify({ ownerId: owner })],
      )
      await db.query(
        `INSERT INTO stage_history (item_id, stage_key, owner_id, entered_at, left_at, kind, reason, run_number)
         VALUES ($1, $2, $3, $4, $5, 'automatic', $6, $7)`,
        [itemId, r.startStage, owner, started, ended, `Run ${number} started`, number],
      )
      const isLast = number === r.past.length
      if (isLast && !r.open) {
        // The item still sits in the Done stage this run ended in.
        await db.query(
          'UPDATE stage_history SET entered_at = $2 WHERE item_id = $1 AND left_at IS NULL',
          [itemId, ended],
        )
        continue
      }
      const nextAgo = r.past[number]?.[0]
      await db.query(
        `INSERT INTO stage_history (item_id, stage_key, owner_id, entered_at, left_at, run_number)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          itemId,
          outcome === 'cancelled' ? r.cancelStage : r.doneStage,
          owner,
          ended,
          nextAgo === undefined ? openStart : new Date(now - nextAgo * DAY),
          number,
        ],
      )
    }
    if (r.open) {
      number++
      await db.query(
        `INSERT INTO item_runs (item_id, number, started_at, started_by, start_stage)
         VALUES ($1, $2, $3, 'schedule', $4)`,
        [itemId, number, openStart, r.startStage],
      )
      await db.query(
        `INSERT INTO stage_history (item_id, stage_key, owner_id, entered_at, left_at, kind, reason, run_number)
         VALUES ($1, $2, $3, $4, $5, 'automatic', $6, $7)`,
        [itemId, r.startStage, owner, openStart, currentEntered, `Run ${number} started`, number],
      )
    }
    // The current stage pass ends the last run (done) or belongs to the open one.
    await db.query(
      'UPDATE stage_history SET run_number = $2 WHERE item_id = $1 AND left_at IS NULL',
      [itemId, number],
    )
    await db.query('UPDATE work_items SET current_run = $2 WHERE id = $1', [itemId, number])
    await db.query(
      `INSERT INTO item_schedules (item_id, rule, start_stage, owner_id, tz, next_at, pending_start, created_by)
       VALUES ($1, $2::jsonb, $3, $4, 'Asia/Kolkata', $5, $6, $7)`,
      [
        itemId,
        JSON.stringify(r.rule),
        r.startStage,
        owner,
        nextRunAfter(r.rule, new Date(now), 'Asia/Kolkata'),
        r.pending === true,
        ASHA,
      ],
    )
  }
}

type Verdict = readonly [string, 'approved' | 'changes_requested', string]

async function seedReviews(db: Queryable, ids: Map<string, string>, now: number): Promise<void> {
  const rounds: readonly (readonly [
    string,
    string,
    readonly string[],
    readonly Verdict[],
    string,
  ])[] = [
    // Open: one reviewer approved, one still to answer.
    [
      'home',
      ASHA,
      ['user-6', 'user-10'],
      [['user-6', 'approved', 'Looks good on mobile too.']],
      'open',
    ],
    // Open, with Asha as a reviewer who has not answered yet.
    ['login', 'user-9', [ASHA, 'user-5'], [], 'open'],
    // Approved earlier, before client review.
    ['village', ASHA, ['user-9'], [['user-9', 'approved', 'Totals match the source.']], 'approved'],
  ]
  for (const [ref, by, reviewers, verdicts, state] of rounds) {
    const itemId = ids.get(ref)
    if (!itemId) continue
    const [pass] = await db.query<{ seq: number; stage_key: string }>(
      'SELECT seq, stage_key FROM stage_history WHERE item_id = $1 AND left_at IS NULL',
      [itemId],
    )
    if (!pass) continue
    const [round] = await db.query<{ id: number }>(
      `INSERT INTO review_rounds (item_id, number, history_seq, stage_key, requested_by, opened_at, state, closed_at, closed_by)
       VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        itemId,
        pass.seq,
        pass.stage_key,
        by,
        new Date(now - 20 * HOUR),
        state,
        state === 'open' ? null : new Date(now - 4 * HOUR),
        state === 'open' ? null : (verdicts[0]?.[0] ?? null),
      ],
    )
    if (!round) continue
    for (const user of reviewers)
      await db.query('INSERT INTO review_reviewers (round_id, user_id) VALUES ($1, $2)', [
        round.id,
        user,
      ])
    for (const [user, verdict, comment] of verdicts)
      await db.query(
        'INSERT INTO review_verdicts (round_id, user_id, verdict, comment, at) VALUES ($1, $2, $3, $4, $5)',
        [round.id, user, verdict, comment, new Date(now - 6 * HOUR)],
      )
  }
}

async function seedComments(db: Queryable, ids: Map<string, string>, now: number): Promise<void> {
  const comments: readonly (readonly [string, string, string, boolean, number])[] = [
    [
      'rain',
      'user-7',
      'Source files for October are in. @[Chen Wei](user-3) can you start the joins?',
      false,
      50,
    ],
    [
      'rain',
      'user-3',
      'On it. Two districts were renamed this month, so I am mapping the old codes first.',
      false,
      46,
    ],
    [
      'rain',
      'user-9',
      'Internal note: the client asked for the anomaly column to be kept this time.',
      true,
      30,
    ],
    [
      'rain',
      'user-3',
      '@[Asha Rao](user-1) joins are done except the two renamed districts. Chart attached.',
      false,
      20,
    ],
    [
      'home',
      'user-6',
      'Approved. One small thing: the featured list wraps oddly at 1280px.',
      false,
      7,
    ],
    [
      'home',
      ASHA,
      'Thanks, fixed the wrap. @[Ines Costa](user-9) do you want a look before it goes out?',
      false,
      5,
    ],
    [
      'venue',
      'user-8',
      'Hall B has the best transport links, but Hall C is cheapest. Quotes attached.',
      false,
      26,
    ],
    ['venue', ASHA, 'Let us go with Hall B if catering comes in under budget.', false, 22],
    [
      'rate',
      'user-11',
      'Should the limit be per key or per address for anonymous calls?',
      false,
      70,
    ],
    [
      'zeros',
      'user-5',
      'Reproduced: Excel strips them. Exporting the codes as text fixes it.',
      false,
      10,
    ],
  ]
  for (const [ref, author, body, internal, hoursAgo] of comments) {
    const itemId = ids.get(ref)
    if (!itemId) continue
    await db.query(
      'INSERT INTO comments (item_id, author_id, body, internal, created_at) VALUES ($1, $2, $3, $4, $5)',
      [itemId, author, body, internal, new Date(now - hoursAgo * HOUR)],
    )
  }
}

async function seedRequests(db: Queryable, ids: Map<string, string>, now: number): Promise<void> {
  const forms: readonly (readonly [string, string, string, string, string, readonly object[]])[] = [
    [
      'form-data-extract',
      'DATA',
      'Data extract or report',
      'Ask the data team for an extract, a table or a chart.',
      'analysis',
      [
        { key: 'dataset', label: 'Which dataset?', type: 'short_text', required: true },
        { key: 'years', label: 'Which years or months?', type: 'short_text', required: false },
        {
          key: 'format',
          label: 'Format',
          type: 'pick_one',
          required: true,
          options: ['Excel', 'CSV', 'Chart'],
        },
        { key: 'needed_by', label: 'Needed by', type: 'date', required: false },
      ],
    ],
    [
      'form-ops-event',
      'OPS',
      'Event or meeting support',
      'Rooms, equipment, catering or travel for an event.',
      'backlog',
      [
        { key: 'when', label: 'When is it?', type: 'date', required: true },
        { key: 'people', label: 'How many people?', type: 'short_text', required: true },
        { key: 'details', label: 'What do you need?', type: 'long_text', required: false },
      ],
    ],
    [
      'form-eng-problem',
      'ENG',
      'Problem with an internal tool',
      'Something broken or slow? Tell us what happened.',
      'backlog',
      [
        { key: 'tool', label: 'Which tool?', type: 'short_text', required: true },
        { key: 'what', label: 'What happened?', type: 'long_text', required: true },
      ],
    ],
  ]
  for (const [id, team, name, intro, start, questions] of forms)
    await db.query(
      'INSERT INTO intake_forms (id, team_id, name, intro, questions, start_stage, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)',
      [id, team, name, intro, JSON.stringify(questions), start, ASHA],
    )

  // [id, form, requester, title, answers, status, note, decided by, linked item, hours ago]
  type Row = readonly [
    string,
    string,
    string,
    string,
    object,
    string,
    string | null,
    string | null,
    string | null,
    number,
  ]
  const requests: readonly Row[] = [
    [
      'req-1',
      'form-data-extract',
      'user-11',
      'School enrolment by block, 2019 to 2025',
      { dataset: 'School enrolment (sample)', years: '2019 to 2025', format: 'Excel' },
      'new',
      null,
      null,
      null,
      5,
    ],
    [
      'req-2',
      'form-data-extract',
      ASHA,
      'Rainfall anomalies for the board meeting',
      { dataset: 'District rainfall', years: 'Last 12 months', format: 'Chart' },
      'new',
      null,
      null,
      null,
      26,
    ],
    [
      'req-3',
      'form-data-extract',
      ASHA,
      'Health centre counts by district',
      { dataset: 'Health centres (sample)', format: 'CSV' },
      'needs_info',
      'Which districts? The full set is over 700. A state-level list would help.',
      'user-7',
      null,
      50,
    ],
    [
      'req-4',
      'form-ops-event',
      ASHA,
      'Town hall on 12 December',
      { when: '2026-12-12', people: '120', details: 'Projector, two microphones, tea for 120.' },
      'accepted',
      null,
      'user-4',
      'venue',
      80,
    ],
    [
      'req-5',
      'form-eng-problem',
      'user-12',
      'Report builder is slow',
      { tool: 'Report builder', what: 'Takes a minute to open a saved report.' },
      'declined',
      'Already being fixed as part of the load test work. We will update you there.',
      'user-5',
      null,
      120,
    ],
    [
      'req-6',
      'form-ops-event',
      'user-6',
      'Projector for training room B',
      { when: '2026-12-02', people: '15' },
      'new',
      null,
      null,
      null,
      3,
    ],
    [
      'req-7',
      'form-eng-problem',
      'user-9',
      'Sign-in times out on the VPN',
      { tool: 'Sign-in', what: 'The code page expires before the email arrives when on the VPN.' },
      'accepted',
      null,
      'user-5',
      'login',
      40,
    ],
  ]
  for (const [id, form, by, title, answers, status, note, decidedBy, item, hoursAgo] of requests) {
    const at = new Date(now - hoursAgo * HOUR)
    await db.query(
      `INSERT INTO requests (id, form_id, requester_id, title, answers, status, note, item_id, decided_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        form,
        by,
        title,
        JSON.stringify(answers),
        status,
        note,
        item ? (ids.get(item) ?? null) : null,
        decidedBy,
        at,
        status === 'new' ? at : new Date(at.getTime() + 4 * HOUR),
      ],
    )
  }
}

async function seedFiles(db: Queryable, ids: Map<string, string>, now: number): Promise<void> {
  for (const f of SAMPLE_FILES) {
    const itemId = ids.get(f.ref)
    if (!itemId) continue
    const [item] = await db.query<{ team_id: string }>(
      'SELECT team_id FROM work_items WHERE id = $1',
      [itemId],
    )
    if (!item) continue
    await db.query(
      `INSERT INTO attachments (id, item_id, name, content_type, size_bytes, storage_key, uploaded_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        f.id,
        itemId,
        f.name,
        f.type,
        f.bytes().length,
        `${item.team_id}/${itemId}/${f.id}`,
        f.by,
        new Date(now - f.daysAgo * DAY),
      ],
    )
  }
}

async function seedFields(db: Queryable): Promise<void> {
  await db.query(`INSERT INTO team_field_settings (team_id, field_id, enabled) VALUES
      ('DATA', 'lib-source', true), ('DATA', 'lib-frequency', true), ('DATA', 'lib-reviewers', true),
      ('WEB', 'lib-reviewers', true)
    ON CONFLICT DO NOTHING`)
  await db.query(`INSERT INTO field_defs (id, team_id, key, label, type, options, position) VALUES
      ('ops-venue', 'OPS', 'venue', 'Venue', 'short_text', '[]', 10),
      ('ops-attendees', 'OPS', 'attendees', 'Expected attendees', 'number', '[]', 11),
      ('ops-budget', 'OPS', 'budget_line', 'Budget line', 'pick_one', '["Events","Facilities","Travel"]', 12),
      ('eng-severity', 'ENG', 'severity', 'Severity', 'pick_one', '["Low","Medium","High","Critical"]', 10)
    ON CONFLICT DO NOTHING`)
  // A spread of values, so the field filters and columns on the Items list have something to show.
  // hashtext(id) scatters them; seq would not, because the sample items are dealt out in turn.
  await db.query(`UPDATE work_items SET fields = fields || jsonb_build_object(
        'budget_line', (ARRAY['Events','Facilities','Travel'])[1 + abs(hashtext(id)) % 3],
        'attendees', 20 + (abs(hashtext(id || 'a')) % 9) * 15,
        'venue', (ARRAY['Town Hall','Conference room B','Rooftop','Online'])[1 + abs(hashtext(id || 'v')) % 4])
      WHERE team_id = 'OPS' AND abs(hashtext(id)) % 4 <> 0`)
  await db.query(`UPDATE work_items SET fields = fields || jsonb_build_object(
        'severity', (ARRAY['Low','Medium','High','Critical'])[1 + abs(hashtext(id)) % 4])
      WHERE team_id = 'ENG' AND abs(hashtext(id)) % 3 <> 0`)
  await db.query(`UPDATE work_items SET fields = fields || jsonb_build_object(
        'frequency', (ARRAY['Monthly','Quarterly','Yearly'])[1 + abs(hashtext(id)) % 3],
        'source', (ARRAY['Census of India','IMD','Agmarknet','UDISE+'])[1 + abs(hashtext(id || 's')) % 4])
      WHERE team_id = 'DATA' AND abs(hashtext(id)) % 2 = 1`)
}

/** Typed links between sample items, and two saved views of the Items list. */
async function seedLinksAndViews(db: Queryable, ids: Map<string, string>): Promise<void> {
  const links: readonly (readonly [string, string, string])[] = [
    ['rate', 'relates_to', 'login'],
    ['rain', 'split_into', 'village'],
    ['deck', 'relates_to', 'rate'],
  ]
  for (const [from, kind, to] of links) {
    const [a, b] = [ids.get(from), ids.get(to)]
    if (!a || !b) continue
    await db.query(
      `INSERT INTO item_links (id, from_id, to_id, kind, created_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING`,
      [`show-link-${from}-${to}`, a, b, kind, ASHA],
    )
  }
  const views: readonly (readonly [string, string, string, boolean])[] = [
    ['show-view-overdue', 'Overdue, oldest first', 'due=overdue&sort=due&dir=asc', true],
    ['show-view-flight', 'API and Web in flight', 'team=API,WEB&stage=doing,review', false],
  ]
  for (const [id, name, query, shared] of views) {
    await db.query(
      `INSERT INTO saved_views (id, owner_id, name, query, shared) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING`,
      [id, ASHA, name, itemFiltersToQuery(parseItemFilters(query)), shared],
    )
  }
}

/** A few recorded changes, so the Activity tab has more than stage moves to show. */
async function seedActivity(db: Queryable, ids: Map<string, string>, now: number): Promise<void> {
  const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString()
  const due = (days: number) => new Date(now + days * 86_400_000).toISOString().slice(0, 10)
  // [item ref, hours ago, actor, field, before, after]
  type Event = readonly [string, number, string, string, unknown, unknown]
  const events: readonly Event[] = [
    ['rate', 200, 'user-3', 'priority', 2, 4],
    ['rate', 190, 'user-3', 'owner', 'user-5', ASHA],
    ['rate', 150, ASHA, 'due', due(-9), due(-2)],
    ['rate', 149, ASHA, 'labels', ['portal'], ['portal', 'security']],
    ['rate', 70, ASHA, 'estimate', 3, 5],
    [
      'rate',
      30,
      'user-3',
      'title',
      'Rate limits for the data API',
      'Rate limits for the public data API',
    ],
    ['login', 60, 'user-9', 'due', null, due(4)],
    ['login', 22, 'user-9', 'priority', 1, 3],
  ]
  for (const [ref, hoursAgo, actor, field, before, after] of events) {
    const itemId = ids.get(ref)
    if (!itemId) continue
    await db.query(
      'INSERT INTO item_events (item_id, at, actor_id, field, before, after) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)',
      [itemId, at(hoursAgo), actor, field, JSON.stringify(before), JSON.stringify(after)],
    )
  }
}

async function seedInbox(db: Queryable, ids: Map<string, string>, now: number): Promise<void> {
  const [mention] = await db.query<{ id: number }>(
    "SELECT id FROM comments WHERE item_id = $1 AND body LIKE '%(user-1)%' ORDER BY id LIMIT 1",
    [ids.get('rain') ?? ''],
  )
  // [kind, item ref, request id, actor, hours ago, read]
  type Entry = readonly [string, string | null, string | null, string | null, number, boolean]
  const entries: readonly Entry[] = [
    ['mentioned', 'rain', null, 'user-3', 20, false],
    ['run_started', 'rain', null, null, 216, true],
    ['run_blocked', 'deck', null, null, 2, false],
    ['assigned', 'rate', null, 'user-3', 140, true],
    ['review_requested', 'login', null, 'user-9', 20, false],
    ['review_approved', 'village', null, 'user-9', 4, false],
    ['review_changes_requested', 'a11y', null, 'user-10', 30, true],
    ['commented', 'venue', null, 'user-8', 26, true],
    ['request_new', null, 'req-6', 'user-6', 3, false],
    ['waiting_on', 'login', null, 'user-9', 22, false],
    ['request_update', null, 'req-3', 'user-7', 46, false],
    ['request_update', null, 'req-4', 'user-4', 76, true],
  ]
  // Oldest first, so the inbox's newest-first order matches the times.
  const oldestFirst = [...entries].sort((a, b) => b[4] - a[4])
  for (const [kind, ref, request, actor, hoursAgo, read] of oldestFirst) {
    const at = new Date(now - hoursAgo * HOUR)
    await db.query(
      `INSERT INTO inbox (user_id, kind, item_id, actor_id, comment_id, request_id, created_at, read_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        ASHA,
        kind,
        ref ? (ids.get(ref) ?? null) : null,
        actor,
        kind === 'mentioned' ? (mention?.id ?? null) : null,
        request,
        at,
        read ? new Date(at.getTime() + HOUR) : null,
      ],
    )
  }
}

/** Writes the sample files' bytes. Safe on every start: files already there are left alone. */
export async function writeSampleFiles(db: Queryable, files: FileStore): Promise<void> {
  const rows = await db.query<{ id: string; storage_key: string; content_type: string }>(
    'SELECT id, storage_key, content_type FROM attachments WHERE id = ANY($1)',
    [SAMPLE_FILES.map((f) => f.id)],
  )
  for (const row of rows) {
    if (await files.get(row.storage_key)) continue
    const file = SAMPLE_FILES.find((f) => f.id === row.id)
    if (file) await files.put(row.storage_key, file.bytes(), row.content_type)
  }
}

/** A small generated PNG: a bar chart in the Midnight indigo on a dark background. */
export function samplePng(width = 320, height = 160): Buffer {
  const bars = [38, 52, 47, 70, 64, 88, 76, 95, 81, 60, 72, 90]
  const stride = width * 3 + 1
  const raw = Buffer.alloc(stride * height)
  const barWidth = Math.floor(width / bars.length)
  const base = height - 10
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0
    for (let x = 0; x < width; x++) {
      const value = bars[Math.floor(x / barWidth)] ?? 0
      const top = base - Math.round((value / 100) * (height - 30))
      const inBar = x % barWidth > 3 && y >= top && y < base
      const [r, g, b] = inBar ? [99, 102, 241] : y === base ? [63, 63, 70] : [24, 24, 27]
      const at = y * stride + 1 + x * 3
      raw[at] = r
      raw[at + 1] = g
      raw[at + 2] = b
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Next steps, who is waiting on whom, a few stale statuses and recorded decisions. */
async function seedCommitments(
  db: Queryable,
  ids: Map<string, string>,
  now: number,
): Promise<void> {
  // [item, next step, waiting on, days waiting, hours since the status was confirmed]
  type Step = readonly [string, string, string | null, number, number]
  const steps: readonly Step[] = [
    ['rain', 'Check the two renamed districts with Chen', null, 0, 20],
    ['rain-2', 'Map the old district codes to the new ones', null, 0, 26],
    ['deck', 'Collect this week\u2019s numbers from the team leads', 'user-8', 2, 48],
    ['home', 'Fix the wrap at 1280px, then ask for approval', null, 0, 5],
    ['rate', 'Agree the limit for anonymous calls', 'user-11', 3, 70],
    ['zeros', 'Export district codes as text', null, 0, 10],
    ['venue', 'Choose between Hall B and Hall C', 'user-8', 1, 22],
    ['venue-2', 'Chase the second caterer for a quote', null, 0, 30],
    ['village', 'Wait for the client\u2019s sign-off', null, 0, 40],
    // Two that other people own and that wait on Asha.
    ['login', 'Review the new error wording', ASHA, 1, 22],
    ['portal-3', 'Decide the default sort order', ASHA, 4, 96],
  ]
  for (const [ref, nextStep, waitingOn, days, hours] of steps) {
    const id = ids.get(ref)
    if (!id) continue
    await db.query(
      `UPDATE work_items SET next_step = $2, waiting_on = $3, waiting_since = $4, confirmed_at = $5
       WHERE id = $1`,
      [
        id,
        nextStep,
        waitingOn,
        waitingOn ? new Date(now - days * DAY) : null,
        new Date(now - hours * HOUR),
      ],
    )
  }
  // Two items in progress that nobody has moved or confirmed for a while, so the stale mark shows.
  for (const [ref, days] of [
    ['village', 9],
    ['portal-6', 12],
  ] as const) {
    const id = ids.get(ref)
    if (!id) continue
    const at = new Date(now - days * DAY)
    await db.query(
      'UPDATE stage_history SET entered_at = $2 WHERE item_id = $1 AND left_at IS NULL',
      [id, at],
    )
    await db.query(
      `UPDATE stage_history SET entered_at = $2::timestamptz - interval '5 days', left_at = $2
       WHERE item_id = $1 AND left_at IS NOT NULL`,
      [id, at],
    )
    await db.query('UPDATE work_items SET confirmed_at = $2 WHERE id = $1', [id, at])
  }

  // [item, decision, reason, decided by, days ago]
  type Choice = readonly [string, string, string, string, number]
  const choices: readonly Choice[] = [
    [
      'rain',
      'Keep the anomaly column in every monthly refresh',
      'The client uses it in their own report. Leaving it out broke their dashboard in September.',
      'user-7',
      6,
    ],
    [
      'venue',
      'Go with Hall B if catering comes in under budget',
      'Best transport links. Hall C is cheaper but 40 minutes from the station.',
      ASHA,
      1,
    ],
    [
      'rate',
      'Limit by API key: 100 requests a minute',
      'A limit per address would block whole offices that share one connection.',
      'user-11',
      4,
    ],
    [
      'home',
      'Six featured datasets, chosen by the data team',
      'Personalised suggestions are out of scope for the launch.',
      ASHA,
      5,
    ],
    [
      'portal-1',
      'Downloads as CSV and Excel only at launch',
      'PDF export had little demand in the pilot and doubles the testing.',
      'user-6',
      8,
    ],
  ]
  for (const [index, [ref, title, reason, by, daysAgo]] of choices.entries()) {
    const id = ids.get(ref)
    if (!id) continue
    await db.query(
      `INSERT INTO decisions (id, item_id, team_id, project_id, title, reason, decided_by, decided_on, created_by, created_at)
       SELECT $1, w.id, w.team_id, w.project_id, $3, $4, $5, current_date - $6::int, $5, $7
       FROM work_items w WHERE w.id = $2`,
      [`show-decision-${index + 1}`, id, title, reason, by, daysAgo, new Date(now - daysAgo * DAY)],
    )
  }
}

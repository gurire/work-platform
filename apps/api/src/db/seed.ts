import { seedShowcase } from './seed-showcase.js'
import { generateSampleWorkItems, SAMPLE_USERS } from '@wm/shared'
import { seedFlowHistory } from './seed-flow.js'
import type { Db, Queryable } from './db.js'

/**
 * Made-up data for local development only. Never real company, client or Jira data.
 * Teams ENG, WEB, API and OPS are open; SEC is private.
 */
const PIPELINE_STAGES = [
  ['analysis', 'Analysis', 'todo'],
  ['sourcing', 'Sourcing', 'in_progress'],
  ['enrichment', 'Enrichment', 'in_progress'],
  ['processing', 'Processing', 'in_progress'],
  ['validation', 'Validation', 'in_progress'],
  ['client_review', 'Client review', 'in_progress'],
  ['published', 'Published', 'done'],
  ['dropped', 'Dropped', 'cancelled'],
] as const

const DATASETS = [
  'Rainfall by district',
  'School enrolment by block',
  'Road length by category',
  'Health centres by district',
  'Crop yield estimates',
  'Household water connections',
  'Bank branches by district',
  'Livestock census summary',
  'Market prices',
  'Vehicle registrations by fuel',
]

const SOURCES = [
  'Meteorological department',
  'Education department',
  'Roads department',
  'Health department',
  'Agriculture department',
]

const DATASET_FIELDS = [
  { key: 'source', label: 'Source', kind: 'text', required: true },
  {
    key: 'frequency',
    label: 'Frequency',
    kind: 'choice',
    required: false,
    options: ['monthly', 'quarterly', 'yearly'],
  },
  { key: 'rows', label: 'Rows', kind: 'number', required: false },
  { key: 'refreshed', label: 'Last refreshed', kind: 'date', required: false },
  { key: 'url', label: 'Link', kind: 'link', required: false },
]

export async function seedDevData(db: Db, itemCount = 2000, pipelineCount = 300): Promise<void> {
  // Placeholder people (names on imported things) do not count: a development database that
  // only holds an import still gets its sample people to sign in as.
  const existing = await db.query<{ count: string }>(
    "SELECT count(*) AS count FROM users WHERE kind = 'person'",
  )
  if (Number(existing[0]?.count ?? 0) > 0) return

  // A development database that holds an import gets the sample people only, so there is
  // someone to sign in as. The sample items are left out: several of the steps below rewrite
  // owners, dates and stage history across every item, and imported ones must stay as imported.
  const [holdsImport] = await db.query(
    'SELECT 1 FROM work_items WHERE imported IS NOT NULL LIMIT 1',
  )
  if (holdsImport) {
    for (const [index, user] of SAMPLE_USERS.entries())
      await db.query('INSERT INTO users (id, name, org_role) VALUES ($1, $2, $3)', [
        user.id,
        user.name,
        index === 0 ? 'org_admin' : index === SAMPLE_USERS.length - 1 ? 'viewer' : 'member',
      ])
    return
  }

  const teams = [
    { id: 'ENG', name: 'Engineering', isPrivate: false },
    { id: 'WEB', name: 'Web', isPrivate: false },
    { id: 'API', name: 'API', isPrivate: false },
    { id: 'OPS', name: 'Operations', isPrivate: false },
    { id: 'SEC', name: 'Security', isPrivate: true },
  ]
  for (const team of teams) {
    await db.query('INSERT INTO teams (id, key, name, is_private) VALUES ($1, $1, $2, $3)', [
      team.id,
      team.name,
      team.isPrivate,
    ])
  }

  // user-1 is the org admin, user-12 a viewer, the rest members spread over the open teams.
  for (const [index, user] of SAMPLE_USERS.entries()) {
    const orgRole =
      index === 0 ? 'org_admin' : index === SAMPLE_USERS.length - 1 ? 'viewer' : 'member'
    await db.query('INSERT INTO users (id, name, org_role) VALUES ($1, $2, $3)', [
      user.id,
      user.name,
      orgRole,
    ])
    if (orgRole !== 'member') continue
    const team = teams[index % 4]
    if (!team) continue
    await db.query('INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)', [
      team.id,
      user.id,
      index <= 4 ? 'admin' : 'member',
    ])
  }
  await db.query(
    "INSERT INTO team_members (team_id, user_id, role) VALUES ('SEC', 'user-2', 'admin')",
  )

  // Made-up emails, so sign-in can be tried against a dev user pool (specs/sign-in.md).
  await db.exec(
    "UPDATE users SET email = lower(replace(name, ' ', '.')) || '@example.org' WHERE email IS NULL",
  )

  // DATA is a made-up pipeline team: its own stages, and a hand-over clears the owner.
  await db.query(
    "INSERT INTO teams (id, key, name, is_private, hand_off_clears_owner) VALUES ('DATA', 'DATA', 'Data Pipeline', false, true)",
  )
  await db.query("DELETE FROM stages WHERE team_id = 'DATA'")
  for (const [position, [key, name, category]] of PIPELINE_STAGES.entries()) {
    await db.query(
      "INSERT INTO stages (team_id, key, name, category, position) VALUES ('DATA', $1, $2, $3, $4)",
      [key, name, category, position + 1],
    )
  }
  // Validation needs two checks and a coverage value before an item can go to client review.
  await db.exec(`INSERT INTO stage_steps (team_id, stage_key, label, position) VALUES
    ('DATA', 'validation', 'Totals checked against the source', 1),
    ('DATA', 'validation', 'Units and column names confirmed', 2)`)
  await db.exec(`INSERT INTO stage_required_fields (team_id, stage_key, field_key, label) VALUES
    ('DATA', 'validation', 'coverage', 'Coverage')`)
  await db.exec(`INSERT INTO team_members (team_id, user_id, role) VALUES
    ('DATA', 'user-7', 'admin'), ('DATA', 'user-3', 'member'), ('DATA', 'user-4', 'member'),
    ('DATA', 'user-9', 'reviewer')`)
  // Validation is also a review stage: changes requested send the item back to Processing.
  await db.exec(
    "UPDATE stages SET review_send_back_to = 'processing' WHERE team_id = 'DATA' AND key = 'validation'",
  )
  // Limits and targets (specs/stage-limits.md), set low enough that the board shows warnings.
  await db.exec(`UPDATE stages SET item_limit = 30, target_hours = 72
    WHERE team_id = 'DATA' AND key = 'validation'`)
  await db.exec(`UPDATE stages SET item_limit = 40 WHERE team_id = 'DATA' AND key = 'processing'`)
  await db.exec(`UPDATE stages SET target_hours = 120 WHERE team_id = 'DATA' AND key = 'sourcing'`)

  // Records (specs/records.md): one Dataset record per dataset, looked after by DATA.
  await db.query(
    "INSERT INTO record_types (key, name, fields) VALUES ('dataset', 'Dataset', $1::jsonb)",
    [JSON.stringify(DATASET_FIELDS)],
  )
  const frequencies = ['monthly', 'quarterly', 'yearly'] as const
  for (const [index, name] of DATASETS.entries()) {
    const values = {
      source: SOURCES[index % SOURCES.length] ?? 'Department',
      frequency: frequencies[index % frequencies.length] ?? 'yearly',
      rows: 1000 + index * 731,
      refreshed: `2026-${String((index % 9) + 1).padStart(2, '0')}-15`,
      url: `https://example.org/data/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    }
    await db.query(
      "INSERT INTO records (id, type_key, team_id, title, values, created_by) VALUES ($1, 'dataset', 'DATA', $2, $3::jsonb, 'user-7')",
      [`rec-dataset-${index + 1}`, name, JSON.stringify(values)],
    )
    await db.query(
      "INSERT INTO record_events (record_id, actor_id, action) VALUES ($1, 'user-7', 'created')",
      [`rec-dataset-${index + 1}`],
    )
  }
  // A record in the private SEC team, which only SEC members can see.
  await db.query(
    "INSERT INTO records (id, type_key, team_id, title, values, created_by) VALUES ('rec-sec-1', 'dataset', 'SEC', 'Access logs', $1::jsonb, 'user-2')",
    [JSON.stringify({ source: 'Internal systems', frequency: 'monthly' })],
  )

  const items = generateSampleWorkItems(itemCount)
  await db.exec('BEGIN')
  const owners = ['user-7', 'user-3', 'user-4', null]
  for (let i = 0; i < pipelineCount; i++) {
    const [key, , category] = PIPELINE_STAGES[i % PIPELINE_STAGES.length] ?? PIPELINE_STAGES[0]
    const owner = owners[i % owners.length] ?? null
    await insertItem(db, {
      id: `data-item-${i + 1}`,
      key: `DATA-${i + 1}`,
      kind: 'deliverable',
      title: `${DATASETS[i % DATASETS.length]}, ${2015 + (i % 10)} refresh`,
      statusId: key,
      statusCategory: category,
      teamId: 'DATA',
      assigneeId: owner,
      createdBy: 'user-7',
      fields:
        i % 2 === 0
          ? { priority: i % 5, coverage: `${2015 + (i % 10)} to 2025` }
          : { priority: i % 5 },
    })
  }
  for (const item of items) {
    await insertItem(db, { ...item, createdBy: item.assigneeId })
  }
  await insertItem(db, {
    ...(items[0] as (typeof items)[number]),
    id: 'item-sec-1',
    key: 'SEC-1',
    teamId: 'SEC',
    title: 'Rotate signing keys',
    assigneeId: 'user-2',
    createdBy: 'user-2',
  })
  // ENG's status follows the code (specs/code-status.md).
  await db.exec(`INSERT INTO code_rules (team_id, event_kind, stage_key) VALUES
    ('ENG', 'pr_opened', 'in_review'), ('ENG', 'checks_failed', 'in_progress'),
    ('ENG', 'pr_merged', 'done')`)
  // Each DATA item is about the dataset in its title.
  await db.exec(`UPDATE work_items
    SET record_id = 'rec-dataset-' || ((substring(key from 6)::int - 1) % ${DATASETS.length} + 1)
    WHERE team_id = 'DATA'`)
  await db.exec("UPDATE work_items SET record_id = 'rec-sec-1' WHERE id = 'item-sec-1'")
  // A few comments, and what they put in Chen's inbox (specs/comments.md).
  // Only for items that exist (tests seed fewer items).
  await db.exec(`INSERT INTO comments (item_id, author_id, body, internal)
    SELECT v.item_id, v.author_id, v.body, v.internal FROM (VALUES
      (1, 'data-item-5', 'user-7', 'Totals look off for 2019. @[Chen Wei](user-3) can you check against the source?', false),
      (2, 'data-item-5', 'user-3', 'Checked: the source revised 2019 last month. Updating now.', false),
      (3, 'data-item-12', 'user-9', 'Units are in thousands, not lakhs. Please fix the column names before review.', true),
      (4, 'data-item-13', 'user-4', '@[Chen Wei](user-3) this one is ready for you to pick up.', false)
    ) AS v(n, item_id, author_id, body, internal)
    JOIN work_items w ON w.id = v.item_id ORDER BY v.n`)
  await db.exec(`INSERT INTO inbox (user_id, kind, item_id, actor_id, comment_id)
    SELECT 'user-3', 'mentioned', item_id, author_id, id FROM comments
    WHERE body LIKE '%(user-3)%'`)
  await db.exec(`INSERT INTO inbox (user_id, kind, item_id, actor_id)
    SELECT 'user-3', v.kind, v.item_id, v.actor_id FROM (VALUES
      ('assigned', 'data-item-2', 'user-7'), ('review_requested', 'data-item-21', 'user-4')
    ) AS v(kind, item_id, actor_id) JOIN work_items w ON w.id = v.item_id`)
  // Spread out how long DATA items have waited in their stage (0 to 8 days), for the board.
  await db.exec(`UPDATE stage_history h
    SET entered_at = now() - make_interval(hours => (substring(w.key from 6)::int * 7) % 200)
    FROM work_items w WHERE w.id = h.item_id AND w.team_id = 'DATA'`)
  // Nine weeks of believable history for the dashboards, and waiting targets on every team.
  await db.exec(`UPDATE stages SET target_hours = 48 WHERE key = 'in_review' AND team_id <> 'DATA'`)
  await db.exec(
    `UPDATE stages SET target_hours = 120 WHERE key = 'in_progress' AND team_id <> 'DATA'`,
  )
  await db.exec(`UPDATE stages SET target_hours = 96 WHERE team_id = 'DATA' AND key = 'processing'`)
  // Validation and client review are DATA's review stages (specs/dashboards.md, section 4).
  await db.exec(`UPDATE stages SET kind = 'review'
    WHERE team_id = 'DATA' AND key IN ('validation', 'client_review')`)
  await seedFlowHistory(db)
  await seedCoreSample(db)
  await seedShowcase(db)
  // An item was created when it first entered a stage, so "Created" matches its history.
  await db.exec(`UPDATE work_items w SET created_at = h.first_entered
    FROM (SELECT item_id, min(entered_at) AS first_entered FROM stage_history GROUP BY item_id) h
    WHERE h.item_id = w.id`)
  await db.exec('COMMIT')
}

export interface NewItem {
  readonly id: string
  readonly key: string
  readonly kind: string
  readonly title: string
  readonly statusId: string
  readonly statusCategory: string
  readonly teamId: string
  readonly assigneeId: string | null
  readonly createdBy: string | null
  readonly fields: Readonly<Record<string, unknown>>
}

export async function insertItem(db: Queryable, item: NewItem): Promise<void> {
  await db.query(
    `INSERT INTO work_items
       (id, key, kind, title, status_id, status_category, team_id, assignee_id, created_by, fields)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
    [
      item.id,
      item.key,
      item.kind,
      item.title,
      item.statusId,
      item.statusCategory,
      item.teamId,
      item.assigneeId,
      item.createdBy,
      JSON.stringify(item.fields),
    ],
  )
  await db.query('INSERT INTO stage_history (item_id, stage_key, owner_id) VALUES ($1, $2, $3)', [
    item.id,
    item.statusId,
    item.assigneeId,
  ])
}

/**
 * Sample projects and milestones for the restart's core model (specs/data-model.md).
 * Generated names only. Runs inside seedDevData's transaction.
 */
export async function seedCoreSample(db: Queryable): Promise<void> {
  // Stages added by the sample data above get their type from category, kind and name.
  await db.query(`UPDATE stages SET stage_type = CASE
      WHEN category = 'todo' THEN 'waiting'
      WHEN category IN ('done', 'cancelled') THEN 'done'
      WHEN kind = 'review' OR review_send_back_to IS NOT NULL OR name ~* '(review|approval|qa)' THEN 'review'
      WHEN kind = 'waiting' THEN 'waiting'
      ELSE 'doing' END,
    done_outcome = CASE category WHEN 'done' THEN 'completed' WHEN 'cancelled' THEN 'cancelled' END`)
  await db.query(`UPDATE teams SET estimate_unit = 'points' WHERE id IN ('WEB', 'API')`)
  const projects: [string, string, number, string, string[]][] = [
    ['census-refresh', 'Census data refresh', 1, 'user-1', ['DATA', 'ENG']],
    ['field-app', 'Field app v2', 2, 'user-2', ['WEB', 'API']],
    ['summit', 'Annual summit', 3, 'user-3', ['OPS']],
  ]
  for (const [id, name, colour, owner, teamIds] of projects) {
    await db.query(
      'INSERT INTO projects (id, name, colour, owner_id, starts_on, ends_on) VALUES ($1, $2, $3, $4, current_date - 30, current_date + 60)',
      [id, name, colour, owner],
    )
    await db.query(
      `INSERT INTO milestones (id, project_id, name, due_on, position) VALUES
         ($1 || '-m1', $1, 'First milestone', current_date + 10, 1),
         ($1 || '-m2', $1, 'Second milestone', current_date + 45, 2)`,
      [id],
    )
    // The 40 oldest top-level items of each team join the project, spread over its milestones.
    await db.query(
      `UPDATE work_items w SET project_id = $1,
         milestone_id = CASE WHEN p.n % 2 = 0 THEN $1 || '-m1' ELSE $1 || '-m2' END,
         due_on = current_date + ((p.n % 50) - 10)::int,
         estimate = (1 + p.n % 8)::int,
         labels = CASE WHEN p.n % 3 = 0 THEN ARRAY['monthly'] WHEN p.n % 5 = 0 THEN ARRAY['portal'] ELSE '{}' END
       FROM (SELECT id, row_number() OVER (PARTITION BY team_id ORDER BY seq) AS n
             FROM work_items WHERE team_id = ANY($2) AND parent_id IS NULL AND deleted_at IS NULL) p
       WHERE w.id = p.id AND p.n <= 40`,
      [id, teamIds],
    )
  }
}

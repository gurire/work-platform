/**
 * Removes everything one import batch created (docs/import-plan.md, section 6.3).
 * Stored attachment bytes are left in the file store; the report says how many.
 */
import type { Db, Queryable } from '../db/db.js'
import { Report } from './report.js'
import { SOURCE } from './run.js'

export class RemoveBlocked extends Error {
  constructor(readonly report: Report) {
    super(
      'Some imported items were changed in the app since the import. Use --force to remove them anyway.',
    )
  }
}

const ids = async (db: Queryable, batch: string, kind: string) =>
  (
    await db.query<{ target_id: string }>(
      'SELECT target_id FROM import_refs WHERE source = $1 AND kind = $2 AND created_batch = $3',
      [SOURCE, kind, batch],
    )
  ).map((r) => r.target_id)

export async function removeBatch(
  db: Db,
  batch: string,
  options: { force?: boolean } = {},
): Promise<Report> {
  const report = new Report()
  const [known] = await db.query('SELECT 1 FROM import_batches WHERE id = $1', [batch])
  if (!known) throw new Error(`There is no import batch "${batch}"`)
  const items = await ids(db, batch, 'item')

  // Work done in the app on imported items would be lost: say so first.
  const touched = await db.query<{ key: string }>(
    `SELECT w.key FROM work_items w WHERE w.id = ANY($1) AND (
       EXISTS (SELECT 1 FROM comments c WHERE c.item_id = w.id AND c.body_source IS NULL)
       OR EXISTS (SELECT 1 FROM item_events e WHERE e.item_id = w.id AND e.source IS NULL)
       OR (SELECT count(*) FROM stage_history h WHERE h.item_id = w.id) > 1)`,
    [items],
  )
  for (const t of touched) report.finding('changed_since_import', t.key)
  if (touched.length > 0 && !options.force) throw new RemoveBlocked(report)

  const removed: Record<string, number> = {}
  await db.transaction(async (tx) => {
    const run = async (kind: string, sql: string, params: unknown[]) => {
      const rows = await tx.query(`${sql} RETURNING 1`, params)
      removed[kind] = (removed[kind] ?? 0) + rows.length
    }
    // Records this batch added, including those on items an earlier batch created.
    const numbers = (list: string[]) => list.filter((v) => /^\d+$/.test(v))
    const comments = numbers(await ids(tx, batch, 'comment'))
    const events = numbers(await ids(tx, batch, 'event'))
    await tx.query('DELETE FROM inbox WHERE comment_id = ANY($1::bigint[]) OR item_id = ANY($2)', [
      comments,
      items,
    ])
    await tx.query('DELETE FROM comment_versions WHERE comment_id = ANY($1::bigint[])', [comments])
    await run('comment', 'DELETE FROM comments WHERE id = ANY($1::bigint[])', [comments])
    await run('event', 'DELETE FROM item_events WHERE seq = ANY($1::bigint[])', [events])
    await run('worklog', 'DELETE FROM item_worklogs WHERE id = ANY($1)', [
      await ids(tx, batch, 'worklog'),
    ])
    await run('attachment', 'DELETE FROM attachments WHERE id = ANY($1)', [
      await ids(tx, batch, 'attachment'),
    ])
    await run('link', 'DELETE FROM item_links WHERE id = ANY($1)', [await ids(tx, batch, 'link')])
    await run('alias', 'DELETE FROM item_key_aliases WHERE key = ANY($1)', [
      await ids(tx, batch, 'alias'),
    ])
    await tx.query(
      `DELETE FROM item_external_refs x USING import_refs r
       WHERE r.source = $1 AND r.kind = 'extref' AND r.created_batch = $2 AND r.target_id = x.item_id || '/' || x.system`,
      [SOURCE, batch],
    )
    await tx.query('UPDATE work_items SET parent_id = NULL WHERE id = ANY($1)', [
      await ids(tx, batch, 'parent'),
    ])

    // The items themselves, with everything that hangs off them.
    await tx.query('UPDATE work_items SET parent_id = NULL WHERE parent_id = ANY($1)', [items])
    await tx.query('UPDATE requests SET item_id = NULL WHERE item_id = ANY($1)', [items])
    await tx.query(
      'DELETE FROM step_events WHERE history_seq IN (SELECT seq FROM stage_history WHERE item_id = ANY($1))',
      [items],
    )
    await tx.query(
      'DELETE FROM review_verdicts WHERE round_id IN (SELECT id FROM review_rounds WHERE item_id = ANY($1))',
      [items],
    )
    await tx.query(
      'DELETE FROM review_reviewers WHERE round_id IN (SELECT id FROM review_rounds WHERE item_id = ANY($1))',
      [items],
    )
    await tx.query(
      'DELETE FROM comment_versions WHERE comment_id IN (SELECT id FROM comments WHERE item_id = ANY($1))',
      [items],
    )
    for (const table of [
      'review_rounds',
      'code_links',
      'code_events',
      'decisions',
      'item_schedules',
      'item_runs',
      'item_external_refs',
      'item_key_aliases',
      'item_worklogs',
      'attachments',
      'comments',
      'item_events',
      'stage_history',
    ])
      await tx.query(`DELETE FROM ${table} WHERE item_id = ANY($1)`, [items])
    await tx.query('DELETE FROM item_links WHERE from_id = ANY($1) OR to_id = ANY($1)', [items])
    await run('item', 'DELETE FROM work_items WHERE id = ANY($1)', [items])

    // Fields, stages and teams this batch created, where nothing else uses them.
    const fields = await ids(tx, batch, 'field')
    await tx.query('DELETE FROM team_field_settings WHERE field_id = ANY($1)', [fields])
    await run('field', 'DELETE FROM field_defs WHERE id = ANY($1)', [fields])
    const adopted = new Set(
      (
        await tx.query<{ target_id: string }>(
          `SELECT target_id FROM import_refs WHERE source = $1 AND kind = 'team'
           AND created_batch = $2 AND meta->>'adopted' = 'true'`,
          [SOURCE, batch],
        )
      ).map((r) => r.target_id),
    )
    for (const team of await ids(tx, batch, 'team')) {
      // A team that was there before the import stays, with the stages the import gave it.
      if (adopted.has(team)) {
        report.finding('team_kept_because_it_was_there_before', team)
        continue
      }
      const [busy] = await tx.query(
        'SELECT 1 FROM work_items WHERE team_id = $1 UNION ALL SELECT 1 FROM team_members WHERE team_id = $1 LIMIT 1',
        [team],
      )
      if (busy) {
        report.finding('team_kept_because_it_is_in_use', team)
        continue
      }
      for (const table of [
        'stage_transitions',
        'stage_required_fields',
        'stage_steps',
        'code_rules',
        'team_field_settings',
        'field_defs',
        'stages',
      ])
        await tx.query(`DELETE FROM ${table} WHERE team_id = $1`, [team])
      await run('team', 'DELETE FROM teams WHERE id = $1', [team])
    }

    // References to rows that no longer exist, whichever batch made them.
    await tx.query('DELETE FROM import_refs WHERE source = $1 AND created_batch = $2', [
      SOURCE,
      batch,
    ])
    for (const [kind, exists] of [
      ['comment', 'SELECT 1 FROM comments c WHERE c.id::text = r.target_id'],
      ['event', 'SELECT 1 FROM item_events e WHERE e.seq::text = r.target_id'],
      ['worklog', 'SELECT 1 FROM item_worklogs l WHERE l.id = r.target_id'],
      ['attachment', 'SELECT 1 FROM attachments a WHERE a.id = r.target_id'],
      ['link', 'SELECT 1 FROM item_links l WHERE l.id = r.target_id'],
      ['alias', 'SELECT 1 FROM item_key_aliases a WHERE a.key = r.target_id'],
      ['pass', 'SELECT 1 FROM stage_history h WHERE h.seq::text = r.target_id'],
      ['parent', 'SELECT 1 FROM work_items w WHERE w.id = r.target_id'],
      [
        'extref',
        "SELECT 1 FROM item_external_refs x WHERE x.item_id || '/' || x.system = r.target_id",
      ],
      ['stage', "SELECT 1 FROM stages s WHERE s.team_id || '/' || s.key = r.target_id"],
      ['field', 'SELECT 1 FROM field_defs f WHERE f.id = r.target_id'],
    ] as const)
      await tx.query(
        `DELETE FROM import_refs r WHERE r.source = $1 AND r.kind = '${kind}' AND NOT EXISTS (${exists})`,
        [SOURCE],
      )
    await tx.query('UPDATE import_refs SET last_batch = created_batch WHERE last_batch = $1', [
      batch,
    ])
    await tx.query('DELETE FROM import_batches WHERE id = $1', [batch])
  })

  // Placeholder people nobody refers to any more. Kept quietly if something still does.
  const people = await db.query<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.kind = 'placeholder'
       AND NOT EXISTS (SELECT 1 FROM import_refs r WHERE r.source = $1 AND r.kind = 'person' AND r.target_id = u.id)`,
    [SOURCE],
  )
  for (const p of people) {
    try {
      await db.query("DELETE FROM users WHERE id = $1 AND kind = 'placeholder'", [p.id])
      removed['person'] = (removed['person'] ?? 0) + 1
    } catch {
      report.finding('person_kept_because_still_referenced', p.id)
    }
  }
  report.notes['removed batch'] = batch
  report.notes['removed'] = removed
  report.notes['stored attachment files'] =
    'left in the file store; delete the import/ folder there if no batch remains'
  return report
}

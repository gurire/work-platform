/**
 * Item events (specs/data-model.md rule 30): every change to an item is recorded with who,
 * what, before, after and when. Routes take a snapshot before they change an item and call
 * recordItemEvents after; the difference is what gets written, so a route cannot forget a field.
 * Stage moves are not recorded here: stage_history already holds them.
 */
import type { Queryable } from './db/db.js'

export type ItemSnapshot = Record<string, unknown>

/** Long text is kept short in the log; the item holds the full current text. */
const LONG_TEXT = 300
const clip = (value: unknown): unknown =>
  typeof value === 'string' && value.length > LONG_TEXT ? `${value.slice(0, LONG_TEXT)}…` : value

const day = (value: string | Date | null): string | null =>
  value === null
    ? null
    : typeof value === 'string'
      ? value.slice(0, 10)
      : value.toISOString().slice(0, 10)

export async function itemSnapshot(db: Queryable, itemId: string): Promise<ItemSnapshot | null> {
  const [row] = await db.query<{
    title: string
    description: string | null
    assignee_id: string | null
    due_on: string | Date | null
    estimate: number | null
    labels: string[] | null
    project_id: string | null
    milestone_id: string | null
    next_step: string | null
    waiting_on: string | null
    fields: Record<string, unknown> | null
  }>(
    `SELECT title, description, assignee_id, due_on, estimate, labels, project_id, milestone_id,
            next_step, waiting_on, fields
     FROM work_items WHERE id = $1`,
    [itemId],
  )
  if (!row) return null
  const snap: ItemSnapshot = {
    title: row.title,
    description: row.description,
    owner: row.assignee_id,
    due: day(row.due_on),
    estimate: row.estimate,
    labels: [...(row.labels ?? [])].sort(),
    project: row.project_id,
    milestone: row.milestone_id,
    next_step: row.next_step,
    waiting_on: row.waiting_on,
    priority: 0,
  }
  for (const [key, value] of Object.entries(row.fields ?? {})) {
    if (key === 'priority') snap['priority'] = typeof value === 'number' ? value : 0
    else snap[`field:${key}`] = value
  }
  return snap
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const emptyish = (v: unknown) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)

/** Writes one event per field that differs from the snapshot. Returns how many were written. */
export async function recordItemEvents(
  db: Queryable,
  actorId: string | null,
  itemId: string,
  before: ItemSnapshot | null,
): Promise<number> {
  const after = await itemSnapshot(db, itemId)
  if (!before || !after) return 0
  let written = 0
  for (const field of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const [was, now] = [before[field], after[field]]
    if (same(was, now) || (emptyish(was) && emptyish(now))) continue
    await db.query(
      'INSERT INTO item_events (item_id, actor_id, field, before, after) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)',
      [
        itemId,
        actorId,
        field,
        JSON.stringify(clip(was) ?? null),
        JSON.stringify(clip(now) ?? null),
      ],
    )
    written++
  }
  return written
}

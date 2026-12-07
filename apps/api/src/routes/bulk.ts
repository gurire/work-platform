/**
 * Bulk changes from the Items list (specs/items-list.md, DRAFT): the same change applied to many
 * items, each checked against the reader's rights on that item's team. Stage moves are left
 * out on purpose: every team has its own stages and rules, so those are made one item at a time.
 */
import type { FastifyInstance } from 'fastify'
import { BULK_LIMIT, decide } from '@wm/shared'
import type { Db } from '../db/db.js'
import { notify } from '../inbox.js'
import { itemSnapshot, recordItemEvents } from '../item-events.js'
import { resolvePrincipal } from '../principal.js'
import { audit } from './items.js'

interface Change {
  assigneeId?: string | null
  priority?: number
  dueOn?: string | null
  addLabels?: string[]
  removeLabels?: string[]
}

export function registerBulkRoutes(
  app: FastifyInstance,
  { db, devAuth }: { db: Db; devAuth: boolean },
): void {
  app.post<{ Body: { ids: string[]; set: Change } }>(
    '/core/items/bulk',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['ids', 'set'],
          properties: {
            ids: {
              type: 'array',
              minItems: 1,
              maxItems: BULK_LIMIT,
              uniqueItems: true,
              items: { type: 'string', minLength: 1, maxLength: 64 },
            },
            set: {
              type: 'object',
              additionalProperties: false,
              minProperties: 1,
              properties: {
                assigneeId: { type: ['string', 'null'], maxLength: 64 },
                priority: { type: 'integer', minimum: 0, maximum: 4 },
                dueOn: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
                addLabels: {
                  type: 'array',
                  maxItems: 10,
                  items: { type: 'string', minLength: 1, maxLength: 40 },
                },
                removeLabels: {
                  type: 'array',
                  maxItems: 10,
                  items: { type: 'string', minLength: 1, maxLength: 40 },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(db, request, devAuth)
      if (!principal) return reply.code(401).send({ error: 'unauthenticated' })
      const { ids, set } = request.body
      if (set.assigneeId) {
        const [user] = await db.query("SELECT 1 FROM users WHERE id = $1 AND kind = 'person'", [
          set.assigneeId,
        ])
        if (!user) return reply.code(400).send({ error: 'unknown_assignee' })
      }
      const tidy = (labels: string[] | undefined) => [
        ...new Set((labels ?? []).map((l) => l.trim().toLowerCase()).filter(Boolean)),
      ]
      const add = tidy(set.addLabels)
      const remove = tidy(set.removeLabels)
      const edits =
        set.priority !== undefined || set.dueOn !== undefined || add.length + remove.length > 0

      const rows = await db.query<{
        id: string
        key: string
        team_id: string
        is_private: boolean
        assignee_id: string | null
      }>(
        `SELECT w.id, w.key, w.team_id, t.is_private, w.assignee_id FROM work_items w
         JOIN teams t ON t.id = w.team_id WHERE w.id = ANY($1) AND w.deleted_at IS NULL`,
        [ids],
      )
      const byId = new Map(rows.map((r) => [r.id, r]))
      const skipped: { id: string; key: string | null; reason: string }[] = []
      let changed = 0
      for (const id of ids) {
        const row = byId.get(id)
        const team = row ? { team: { id: row.team_id, isPrivate: row.is_private } } : null
        if (!row || !team || !decide(principal, 'item.view', team).allowed) {
          skipped.push({ id, key: null, reason: 'not_found' })
          continue
        }
        const may =
          (!edits || decide(principal, 'item.edit', team).allowed) &&
          (set.assigneeId === undefined || decide(principal, 'item.assign', team).allowed)
        if (!may) {
          skipped.push({ id, key: row.key, reason: 'forbidden' })
          continue
        }
        const snapshot = await itemSnapshot(db, row.id)
        await db.query(
          `UPDATE work_items SET
             assignee_id = CASE WHEN $2::boolean THEN $3::text ELSE assignee_id END,
             fields = CASE WHEN $4::boolean THEN jsonb_set(fields, '{priority}', to_jsonb($5::int)) ELSE fields END,
             due_on = CASE WHEN $6::boolean THEN $7::date ELSE due_on END,
             labels = ARRAY(SELECT DISTINCT l FROM unnest(labels || $8::text[]) AS l
                            WHERE NOT (l = ANY($9::text[])) ORDER BY l),
             updated_at = now()
           WHERE id = $1`,
          [
            row.id,
            set.assigneeId !== undefined,
            set.assigneeId ?? null,
            set.priority !== undefined,
            set.priority ?? 0,
            set.dueOn !== undefined,
            set.dueOn ?? null,
            add,
            remove,
          ],
        )
        const written = await recordItemEvents(db, principal.id, row.id, snapshot)
        if (written === 0) continue
        changed++
        if (set.assigneeId !== undefined && set.assigneeId !== row.assignee_id) {
          // The stage pass belongs to the new owner, who hears about it (never about themselves).
          await db.query(
            'UPDATE stage_history SET owner_id = $2 WHERE item_id = $1 AND left_at IS NULL',
            [row.id, set.assigneeId],
          )
          if (set.assigneeId) {
            await notify(db, [
              { userId: set.assigneeId, kind: 'assigned', itemId: row.id, actorId: principal.id },
            ])
          }
        }
      }
      await audit(db, principal, 'item.bulk', null, null, {
        set,
        asked: ids.length,
        changed,
        skipped: skipped.length,
      })
      return { changed, unchanged: ids.length - changed - skipped.length, skipped }
    },
  )
}

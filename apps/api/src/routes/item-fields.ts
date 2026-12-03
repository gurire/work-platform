/**
 * Field values on items (specs/data-model.md rules 15 to 18; specs/items-list.md, DRAFT).
 * Definitions are managed in routes/core.ts; this file reads which fields apply and saves values.
 */
import type { FastifyInstance } from 'fastify'
import { decide, valueFits, type FieldType } from '@wm/shared'
import type { Db, Queryable } from '../db/db.js'
import { resolvePrincipal } from '../principal.js'
import { audit } from './items.js'
import { itemSnapshot, recordItemEvents } from '../item-events.js'

export interface EnabledField {
  key: string
  label: string
  type: FieldType
  options: string[]
  /** Teams that have this field switched on. */
  teamIds: string[]
}

/**
 * The fields switched on for the given teams, one entry per key. Team fields are on unless
 * turned off; library fields are off unless turned on. When two teams use one key for different
 * types, the first (library, then by position) wins and the other team's field is left out.
 */
export async function enabledFields(db: Queryable, teamIds: string[]): Promise<EnabledField[]> {
  if (teamIds.length === 0) return []
  const rows = await db.query<{
    key: string
    label: string
    type: FieldType
    options: string[]
    team_id: string
  }>(
    `SELECT f.key, f.label, f.type, f.options, t.id AS team_id
     FROM field_defs f
     JOIN teams t ON f.team_id IS NULL OR f.team_id = t.id
     LEFT JOIN team_field_settings s ON s.field_id = f.id AND s.team_id = t.id
     WHERE t.id = ANY($1) AND COALESCE(s.enabled, f.team_id IS NOT NULL)
     ORDER BY f.team_id NULLS FIRST, f.position, f.label, t.id`,
    [teamIds],
  )
  const byKey = new Map<string, EnabledField>()
  for (const r of rows) {
    const have = byKey.get(r.key)
    if (!have) {
      byKey.set(r.key, {
        key: r.key,
        label: r.label,
        type: r.type,
        options: [...r.options],
        teamIds: [r.team_id],
      })
    } else if (have.type === r.type) {
      have.teamIds.push(r.team_id)
      for (const o of r.options) if (!have.options.includes(o)) have.options.push(o)
    }
  }
  return [...byKey.values()]
}

const blank = (value: unknown) =>
  value === null || value === '' || (Array.isArray(value) && value.length === 0)

export function registerItemFieldRoutes(
  app: FastifyInstance,
  { db, devAuth }: { db: Db; devAuth: boolean },
): void {
  app.patch<{ Params: { id: string }; Body: { values: Record<string, unknown> } }>(
    '/core/items/:id/fields',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['values'],
          properties: {
            values: {
              type: 'object',
              minProperties: 1,
              maxProperties: 30,
              propertyNames: { pattern: '^[a-z][a-z0-9_]{0,39}$', not: { enum: ['priority'] } },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await resolvePrincipal(db, request, devAuth)
      if (!principal) return reply.code(401).send({ error: 'unauthenticated' })
      const [row] = await db.query<{
        id: string
        team_id: string
        is_private: boolean
        fields: Record<string, unknown>
      }>(
        `SELECT w.id, w.team_id, t.is_private, w.fields FROM work_items w
         JOIN teams t ON t.id = w.team_id WHERE (w.id = $1 OR w.key = $1) AND w.deleted_at IS NULL`,
        [request.params.id],
      )
      const team = row ? { team: { id: row.team_id, isPrivate: row.is_private } } : null
      if (!row || !team || !decide(principal, 'item.view', team).allowed) {
        return reply.code(404).send({ error: 'not_found' })
      }
      if (!decide(principal, 'item.edit', team).allowed) {
        return reply.code(403).send({ error: 'forbidden' })
      }
      const defs = new Map((await enabledFields(db, [row.team_id])).map((f) => [f.key, f]))
      const set: Record<string, unknown> = {}
      const remove: string[] = []
      const changes: Record<string, { from: unknown; to: unknown }> = {}
      for (const [key, value] of Object.entries(request.body.values)) {
        const def = defs.get(key)
        if (!def) return reply.code(400).send({ error: 'unknown_field', field: key })
        if (!valueFits(def.type, value, def.options)) {
          return reply.code(400).send({ error: 'bad_field_value', field: def.label })
        }
        if (def.type === 'person' && !blank(value)) {
          const [user] = await db.query('SELECT 1 FROM users WHERE id = $1', [value])
          if (!user) return reply.code(400).send({ error: 'bad_field_value', field: def.label })
        }
        const before = row.fields[key] ?? null
        const after = blank(value) ? null : value
        if (JSON.stringify(before) === JSON.stringify(after)) continue
        if (after === null) remove.push(key)
        else set[key] = after
        changes[key] = { from: before, to: after }
      }
      if (Object.keys(changes).length > 0) {
        const snapshot = await itemSnapshot(db, row.id)
        await db.query(
          `UPDATE work_items SET fields = (fields - $2::text[]) || $3::jsonb, updated_at = now()
           WHERE id = $1`,
          [row.id, remove, JSON.stringify(set)],
        )
        await recordItemEvents(db, principal.id, row.id, snapshot)
        await audit(db, principal, 'item.fields', row.team_id, row.id, { changes })
      }
      const [after] = await db.query<{ fields: Record<string, unknown> }>(
        'SELECT fields FROM work_items WHERE id = $1',
        [row.id],
      )
      return { fields: after?.fields ?? {} }
    },
  )
}

/**
 * An item's activity (specs/data-model.md rule 30): when it was created, every stage move and
 * every recorded change, newest first.
 */
import type { FastifyInstance } from 'fastify'
import { decide, type FieldType } from '@wm/shared'
import type { Db } from '../db/db.js'
import { resolvePrincipal } from '../principal.js'
import { iso } from './items.js'

/** The newest entries are returned; older ones are counted. */
const ACTIVITY_CAP = 200

export function registerActivityRoutes(
  app: FastifyInstance,
  { db, devAuth }: { db: Db; devAuth: boolean },
): void {
  app.get<{ Params: { id: string } }>('/core/items/:id/activity', async (request, reply) => {
    const principal = await resolvePrincipal(db, request, devAuth)
    if (!principal) return reply.code(401).send({ error: 'unauthenticated' })
    const [item] = await db.query<{
      id: string
      team_id: string
      is_private: boolean
      created_at: string | Date
      created_by: string | null
    }>(
      `SELECT w.id, w.team_id, t.is_private, w.created_at, w.created_by FROM work_items w
       JOIN teams t ON t.id = w.team_id WHERE (w.id = $1 OR w.key = $1) AND w.deleted_at IS NULL`,
      [request.params.id],
    )
    const team = item ? { id: item.team_id, isPrivate: item.is_private } : null
    if (!item || !team || !decide(principal, 'item.view', { team }).allowed) {
      return reply.code(404).send({ error: 'not_found' })
    }

    const events = await db.query<{
      seq: string | number
      at: string | Date
      actor_id: string | null
      field: string
      before: unknown
      after: unknown
      source: string | null
    }>(
      'SELECT seq, at, actor_id, field, before, after, source FROM item_events WHERE item_id = $1 ORDER BY seq',
      [item.id],
    )
    const moves = await db.query<{
      seq: string | number
      stage_key: string
      entered_at: string | Date
      moved_by: string | null
      kind: string | null
      reason: string | null
    }>(
      'SELECT seq, stage_key, entered_at, moved_by, kind, reason FROM stage_history WHERE item_id = $1 ORDER BY seq',
      [item.id],
    )
    const stageName = new Map(
      (
        await db.query<{ key: string; name: string }>(
          'SELECT key, name FROM stages WHERE team_id = $1',
          [item.team_id],
        )
      ).map((s) => [s.key, s.name]),
    )
    // Names for the things an event points at, so the page does not have to look them up.
    const fieldKeys = [
      ...new Set(
        events
          .filter((e) => !e.source && e.field.startsWith('field:'))
          .map((e) => e.field.slice(6)),
      ),
    ]
    const defs = fieldKeys.length
      ? await db.query<{ key: string; label: string; type: FieldType }>(
          `SELECT key, label, type FROM field_defs
           WHERE key = ANY($1) AND (team_id IS NULL OR team_id = $2) ORDER BY team_id NULLS LAST`,
          [fieldKeys, item.team_id],
        )
      : []
    const fieldOf = new Map(defs.map((d) => [d.key, d]))
    const milestoneIds = events
      .filter((e) => !e.source && e.field === 'milestone')
      .flatMap((e) => [e.before, e.after])
      .filter((v): v is string => typeof v === 'string')
    const milestones = milestoneIds.length
      ? await db.query<{ id: string; name: string }>(
          'SELECT id, name FROM milestones WHERE id = ANY($1)',
          [milestoneIds],
        )
      : []

    type Entry = {
      id: string
      at: string
      actorId: string | null
      kind: 'created' | 'moved' | 'changed'
      field?: string
      label?: string
      type?: FieldType
      before?: unknown
      after?: unknown
      moveKind?: string
      reason?: string | null
      /** History brought in from another tool: shown as it was written there, read-only. */
      imported?: boolean
    }
    const entries: Entry[] = [
      { id: 'created', at: iso(item.created_at), actorId: item.created_by, kind: 'created' },
    ]
    moves.forEach((m, i) => {
      const prev = moves[i - 1]
      if (!prev) return
      entries.push({
        id: `move-${m.seq}`,
        at: iso(m.entered_at),
        actorId: m.moved_by,
        kind: 'moved',
        before: stageName.get(prev.stage_key) ?? prev.stage_key,
        after: stageName.get(m.stage_key) ?? m.stage_key,
        moveKind: m.kind ?? 'move',
        reason: m.reason,
      })
    })
    for (const e of events) {
      if (e.source) {
        // The other tool's own field name and values, as text: never read as one of our fields.
        entries.push({
          id: `event-${e.seq}`,
          at: iso(e.at),
          actorId: e.actor_id,
          kind: 'changed',
          field: `imported:${e.field}`,
          label: e.field.charAt(0).toUpperCase() + e.field.slice(1),
          before: e.before,
          after: e.after,
          imported: true,
        })
        continue
      }
      const def = e.field.startsWith('field:') ? fieldOf.get(e.field.slice(6)) : undefined
      entries.push({
        id: `event-${e.seq}`,
        at: iso(e.at),
        actorId: e.actor_id,
        kind: 'changed',
        field: e.field,
        ...(def ? { label: def.label, type: def.type } : {}),
        before: e.before,
        after: e.after,
      })
    }
    entries.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    return {
      entries: entries.slice(0, ACTIVITY_CAP),
      total: entries.length,
      milestones: Object.fromEntries(milestones.map((m) => [m.id, m.name])),
    }
  })
}

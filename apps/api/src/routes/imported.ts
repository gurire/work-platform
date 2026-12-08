/**
 * What an item brought with it from another tool (specs/import.md, DRAFT): its former keys, the
 * facts that have no field of their own, the matching record elsewhere, and its time log.
 * Read-only. An item that was not imported answers with nothing to show.
 */
import type { FastifyInstance } from 'fastify'
import { decide } from '@wm/shared'
import type { Db } from '../db/db.js'
import { resolvePrincipal } from '../principal.js'

const iso = (value: string | Date) => new Date(value).toISOString()

export function registerImportedRoutes(
  app: FastifyInstance,
  { db, devAuth }: { db: Db; devAuth: boolean },
): void {
  app.get<{ Params: { id: string } }>('/core/items/:id/imported', async (request, reply) => {
    const principal = await resolvePrincipal(db, request, devAuth)
    if (!principal) return reply.code(401).send({ error: 'unauthenticated' })
    const [item] = await db.query<{
      id: string
      team_id: string
      is_private: boolean
      imported: Record<string, unknown> | null
      created_by: string | null
      created_at: string | Date
      updated_at: string | Date
    }>(
      `SELECT w.id, w.team_id, t.is_private, w.imported, w.created_by, w.created_at, w.updated_at
       FROM work_items w
       JOIN teams t ON t.id = w.team_id WHERE (w.id = $1 OR w.key = $1) AND w.deleted_at IS NULL`,
      [request.params.id],
    )
    const team = item ? { id: item.team_id, isPrivate: item.is_private } : null
    if (!item || !team || !decide(principal, 'item.view', { team }).allowed)
      return reply.code(404).send({ error: 'not_found' })

    const formerKeys = (
      await db.query<{ key: string }>(
        'SELECT key FROM item_key_aliases WHERE item_id = $1 ORDER BY key',
        [item.id],
      )
    ).map((r) => r.key)
    const external = await db.query<{
      system: string
      external_id: string
      url: string | null
      status: string | null
      present: boolean | null
      matched_by: string | null
    }>(
      'SELECT system, external_id, url, status, present, matched_by FROM item_external_refs WHERE item_id = $1 ORDER BY system',
      [item.id],
    )
    const worklogs = await db.query<{
      id: string
      author_id: string | null
      started_at: string | Date
      minutes: number
      note: string | null
    }>(
      'SELECT id, author_id, started_at, minutes, note FROM item_worklogs WHERE item_id = $1 ORDER BY started_at',
      [item.id],
    )
    const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null)
    const from = item.imported
    return {
      source: from ? text(from['source']) : null,
      details: from
        ? {
            type: text(from['type']),
            priority: text(from['priority']),
            resolution: text(from['resolution']),
            resolvedAt: text(from['resolved']),
            statusThere: text(from['statusInJira']),
            reporterId: text(from['reporterId']),
            creatorId: item.created_by,
            createdAt: iso(item.created_at),
            updatedAt: iso(item.updated_at),
            watchers: typeof from['watchers'] === 'number' ? from['watchers'] : null,
            parentNotImported: text(from['parentNotImported']),
          }
        : null,
      formerKeys,
      external: external.map((x) => ({
        system: x.system,
        id: x.external_id,
        // Only web addresses are passed on as links.
        url: x.url && /^https?:\/\//i.test(x.url) ? x.url : null,
        status: x.status,
        present: x.present,
        matchedBy: x.matched_by,
      })),
      worklogs: worklogs.map((w) => ({
        id: w.id,
        authorId: w.author_id,
        startedAt: iso(w.started_at),
        minutes: w.minutes,
        note: w.note,
      })),
      totalMinutes: worklogs.reduce((sum, w) => sum + w.minutes, 0),
    }
  })
}

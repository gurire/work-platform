/**
 * Typed links between items, and saved views of the Items list (specs/items-list.md, DRAFT).
 */
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  decide,
  itemFiltersToQuery,
  LINK_KINDS,
  LINK_LABEL,
  LINK_LIMITS,
  parseItemFilters,
  SAVED_VIEW_LIMITS,
  SYMMETRIC_LINKS,
  type LinkKind,
  type StageType,
  type UserPrincipal,
} from '@wm/shared'
import type { Db } from '../db/db.js'
import { resolvePrincipal } from '../principal.js'
import { audit, iso } from './items.js'

interface ItemRow {
  id: string
  key: string
  title: string
  team_id: string
  is_private: boolean
  stage_type: StageType
}

const ITEM = `SELECT w.id, w.key, w.title, w.team_id, t.is_private, s.stage_type
  FROM work_items w JOIN teams t ON t.id = w.team_id
  JOIN stages s ON s.team_id = w.team_id AND s.key = w.status_id`

export function registerLinkRoutes(
  app: FastifyInstance,
  { db, devAuth }: { db: Db; devAuth: boolean },
): void {
  async function who(request: FastifyRequest, reply: FastifyReply) {
    const principal = await resolvePrincipal(db, request, devAuth)
    if (!principal) void reply.code(401).send({ error: 'unauthenticated' })
    return principal
  }
  const allowed = (principal: UserPrincipal, action: 'item.view' | 'item.edit', row: ItemRow) =>
    decide(principal, action, { team: { id: row.team_id, isPrivate: row.is_private } }).allowed
  async function findItem(idOrKey: string): Promise<ItemRow | undefined> {
    const [row] = await db.query<ItemRow>(
      `${ITEM} WHERE (w.id = $1 OR w.key = $1) AND w.deleted_at IS NULL`,
      [idOrKey],
    )
    return row
  }

  /* ---------- Links ---------- */

  app.get<{ Params: { id: string } }>('/core/items/:id/links', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    const item = await findItem(request.params.id)
    if (!item || !allowed(principal, 'item.view', item)) {
      return reply.code(404).send({ error: 'not_found' })
    }
    const rows = await db.query<
      ItemRow & { link_id: string; kind: LinkKind; direction: 'out' | 'in' }
    >(
      `SELECT l.id AS link_id, l.kind, CASE WHEN l.from_id = $1 THEN 'out' ELSE 'in' END AS direction,
              o.id, o.key, o.title, o.team_id, o.is_private, o.stage_type
       FROM item_links l
       JOIN (${ITEM} WHERE w.deleted_at IS NULL) o
         ON o.id = CASE WHEN l.from_id = $1 THEN l.to_id ELSE l.from_id END
       WHERE l.from_id = $1 OR l.to_id = $1 ORDER BY l.created_at, l.id`,
      [item.id],
    )
    const visible = rows.filter((r) => allowed(principal, 'item.view', r))
    return {
      links: visible.map((r) => ({
        id: r.link_id,
        kind: r.kind,
        direction: r.direction,
        label: LINK_LABEL[r.kind][r.direction],
        item: { id: r.id, key: r.key, title: r.title, teamId: r.team_id, stageType: r.stage_type },
      })),
      // Links to items in teams the reader cannot see are counted, never described.
      hidden: rows.length - visible.length,
      canEdit: allowed(principal, 'item.edit', item),
    }
  })

  app.post<{ Params: { id: string }; Body: { kind: LinkKind; to: string } }>(
    '/core/items/:id/links',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'to'],
          properties: {
            kind: { type: 'string', enum: [...LINK_KINDS] },
            to: { type: 'string', minLength: 1, maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await who(request, reply)
      if (!principal) return
      const item = await findItem(request.params.id)
      if (!item || !allowed(principal, 'item.view', item)) {
        return reply.code(404).send({ error: 'not_found' })
      }
      if (!allowed(principal, 'item.edit', item)) {
        return reply.code(403).send({ error: 'forbidden' })
      }
      const other = await findItem(request.body.to.trim().toUpperCase())
      // An item the reader cannot see is the same as one that does not exist.
      if (!other || !allowed(principal, 'item.view', other)) {
        return reply.code(400).send({ error: 'unknown_item' })
      }
      if (other.id === item.id) return reply.code(400).send({ error: 'link_to_self' })
      const { kind } = request.body
      const [same] = await db.query(
        `SELECT 1 FROM item_links WHERE kind = $3 AND
           ((from_id = $1 AND to_id = $2) OR ($4::boolean AND from_id = $2 AND to_id = $1))`,
        [item.id, other.id, kind, SYMMETRIC_LINKS.includes(kind)],
      )
      if (same) return reply.code(409).send({ error: 'link_exists' })
      const [count] = await db.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM item_links WHERE from_id = $1 OR to_id = $1',
        [item.id],
      )
      if ((count?.n ?? 0) >= LINK_LIMITS.perItem) {
        return reply.code(400).send({ error: 'too_many_links' })
      }
      const id = randomUUID()
      await db.query(
        'INSERT INTO item_links (id, from_id, to_id, kind, created_by) VALUES ($1, $2, $3, $4, $5)',
        [id, item.id, other.id, kind, principal.id],
      )
      await audit(db, principal, 'item.link.add', item.team_id, item.id, { kind, to: other.key })
      return reply.code(201).send({ id })
    },
  )

  app.delete<{ Params: { id: string } }>('/core/links/:id', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    const [link] = await db.query<{ from_id: string; to_id: string; kind: LinkKind }>(
      'SELECT from_id, to_id, kind FROM item_links WHERE id = $1',
      [request.params.id],
    )
    const from = link ? await findItem(link.from_id) : undefined
    const to = link ? await findItem(link.to_id) : undefined
    const seen = [from, to].filter((i): i is ItemRow => !!i && allowed(principal, 'item.view', i))
    if (!link || seen.length === 0) return reply.code(404).send({ error: 'not_found' })
    // Either end may remove the link, as long as that person can edit the end they can see.
    const editable = seen.find((i) => allowed(principal, 'item.edit', i))
    if (!editable) return reply.code(403).send({ error: 'forbidden' })
    await db.query('DELETE FROM item_links WHERE id = $1', [request.params.id])
    await audit(db, principal, 'item.link.remove', editable.team_id, editable.id, {
      kind: link.kind,
    })
    return { removed: true }
  })

  /* ---------- Saved views ---------- */

  interface ViewRow {
    id: string
    owner_id: string
    name: string
    query: string
    shared: boolean
    created_at: string | Date
  }
  const viewOut = (principal: UserPrincipal) => (v: ViewRow) => ({
    id: v.id,
    name: v.name,
    query: v.query,
    shared: v.shared,
    ownerId: v.owner_id,
    mine: v.owner_id === principal.id,
    createdAt: iso(v.created_at),
  })

  app.get('/core/saved-views', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    // A shared view shares the filters, not the items: each reader still sees only their own.
    const rows = await db.query<ViewRow>(
      `SELECT id, owner_id, name, query, shared, created_at FROM saved_views
       WHERE owner_id = $1 OR shared ORDER BY (owner_id = $1) DESC, lower(name)`,
      [principal.id],
    )
    return { views: rows.map(viewOut(principal)) }
  })

  app.post<{ Body: { name: string; query: string; shared?: boolean } }>(
    '/core/saved-views',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'query'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: SAVED_VIEW_LIMITS.name },
            query: { type: 'string', maxLength: 4000 },
            shared: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await who(request, reply)
      if (!principal) return
      const name = request.body.name.trim()
      if (!name) return reply.code(400).send({ error: 'name_required' })
      const [count] = await db.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM saved_views WHERE owner_id = $1',
        [principal.id],
      )
      if ((count?.n ?? 0) >= SAVED_VIEW_LIMITS.perPerson) {
        return reply.code(400).send({ error: 'too_many_views' })
      }
      // Stored in the one canonical form, without the page number.
      const query = itemFiltersToQuery({ ...parseItemFilters(request.body.query), page: 1 })
      const id = randomUUID()
      await db.query(
        'INSERT INTO saved_views (id, owner_id, name, query, shared) VALUES ($1, $2, $3, $4, $5)',
        [id, principal.id, name, query, request.body.shared === true],
      )
      return reply.code(201).send({ id, name, query, shared: request.body.shared === true })
    },
  )

  app.delete<{ Params: { id: string } }>('/core/saved-views/:id', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    const [view] = await db.query<{ owner_id: string; shared: boolean }>(
      'SELECT owner_id, shared FROM saved_views WHERE id = $1',
      [request.params.id],
    )
    const visible = view && (view.owner_id === principal.id || view.shared)
    if (!view || !visible) return reply.code(404).send({ error: 'not_found' })
    if (view.owner_id !== principal.id && principal.orgRole !== 'org_admin') {
      return reply.code(403).send({ error: 'forbidden' })
    }
    await db.query('DELETE FROM saved_views WHERE id = $1', [request.params.id])
    return { removed: true }
  })
}

/**
 * Commitments (specs/commitments.md, DRAFT): next step, waiting-on, confirming a status, and
 * the decision log. Every read goes through the permission layer.
 */
import { itemSnapshot, recordItemEvents } from '../item-events.js'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { COMMITMENT_LIMITS, decide, type UserPrincipal } from '@wm/shared'
import type { Db } from '../db/db.js'
import { notify } from '../inbox.js'
import { resolvePrincipal } from '../principal.js'
import { ITEM_SELECT, toCoreItem, type CoreItemRow } from './core.js'
import { audit } from './items.js'

interface ItemAccess {
  id: string
  key: string
  team_id: string
  is_private: boolean
  assignee_id: string | null
  waiting_on: string | null
  project_id: string | null
}

interface DecisionRow {
  id: string
  item_id: string
  item_key: string
  item_title: string
  team_id: string
  title: string
  reason: string | null
  decided_by: string
  decided_on: string | Date
  created_at: string | Date
}

const DECISION_SELECT = `SELECT d.id, d.item_id, w.key AS item_key, w.title AS item_title, d.team_id,
    d.title, d.reason, d.decided_by, d.decided_on, d.created_at
  FROM decisions d JOIN work_items w ON w.id = d.item_id
  WHERE d.deleted_at IS NULL AND w.deleted_at IS NULL`

const day = (value: string | Date): string =>
  typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10)

const decisionOut = (d: DecisionRow) => ({
  id: d.id,
  itemId: d.item_id,
  itemKey: d.item_key,
  itemTitle: d.item_title,
  title: d.title,
  reason: d.reason,
  decidedBy: d.decided_by,
  decidedOn: day(d.decided_on),
})

export function registerCommitRoutes(
  app: FastifyInstance,
  { db, devAuth }: { db: Db; devAuth: boolean },
): void {
  async function principalOr401(request: FastifyRequest, reply: FastifyReply) {
    const principal = await resolvePrincipal(db, request, devAuth)
    if (!principal) void reply.code(401).send({ error: 'unauthenticated' })
    return principal
  }

  async function access(
    request: FastifyRequest,
    reply: FastifyReply,
    idOrKey: string,
    action: Parameters<typeof decide>[1] | null,
  ): Promise<{ principal: UserPrincipal; item: ItemAccess } | null> {
    const principal = await principalOr401(request, reply)
    if (!principal) return null
    const [item] = await db.query<ItemAccess>(
      `SELECT w.id, w.key, w.team_id, t.is_private, w.assignee_id, w.waiting_on, w.project_id
       FROM work_items w JOIN teams t ON t.id = w.team_id
       WHERE (w.id = $1 OR w.key = $1) AND w.deleted_at IS NULL`,
      [idOrKey],
    )
    const team = item ? { id: item.team_id, isPrivate: item.is_private } : null
    if (!item || !team || !decide(principal, 'item.view', { team }).allowed) {
      void reply.code(404).send({ error: 'not_found' })
      return null
    }
    if (action && !decide(principal, action, { team }).allowed) {
      void reply.code(403).send({ error: 'forbidden' })
      return null
    }
    return { principal, item }
  }

  async function visibleTeamIds(principal: UserPrincipal): Promise<string[]> {
    const teams = await db.query<{ id: string; is_private: boolean }>(
      'SELECT id, is_private FROM teams',
    )
    return teams
      .filter(
        (t) =>
          decide(principal, 'item.view', { team: { id: t.id, isPrivate: t.is_private } }).allowed,
      )
      .map((t) => t.id)
  }

  async function itemOut(id: string) {
    const [row] = await db.query<CoreItemRow>(`${ITEM_SELECT} WHERE w.id = $1`, [id])
    return row ? toCoreItem(row) : null
  }

  /* ---------- Next step and waiting-on ---------- */

  app.patch<{
    Params: { id: string }
    Body: { nextStep?: string | null; waitingOn?: string | null }
  }>(
    '/core/items/:id/commitment',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            nextStep: { type: ['string', 'null'], maxLength: COMMITMENT_LIMITS.nextStep },
            waitingOn: { type: ['string', 'null'], maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      const ok = await access(request, reply, request.params.id, 'item.edit')
      if (!ok) return
      const { item, principal } = ok
      const body = request.body
      const waitingOn = body.waitingOn === undefined ? item.waiting_on : body.waitingOn || null
      if (body.waitingOn) {
        // The owner is the one waiting, so an item cannot wait on its own owner.
        if (body.waitingOn === item.assignee_id)
          return reply.code(400).send({ error: 'waiting_on_owner' })
        const [user] = await db.query('SELECT 1 FROM users WHERE id = $1', [body.waitingOn])
        if (!user) return reply.code(400).send({ error: 'unknown_user' })
      }
      const changedWaiting = waitingOn !== item.waiting_on
      const snapshot = await itemSnapshot(db, item.id)
      await db.query(
        `UPDATE work_items SET
           next_step = CASE WHEN $2::boolean THEN NULLIF(btrim($3::text), '') ELSE next_step END,
           waiting_on = $4,
           waiting_since = CASE WHEN $5::boolean THEN (CASE WHEN $4::text IS NULL THEN NULL ELSE now() END) ELSE waiting_since END,
           confirmed_at = now(), updated_at = now()
         WHERE id = $1`,
        [item.id, body.nextStep !== undefined, body.nextStep ?? null, waitingOn, changedWaiting],
      )
      if (changedWaiting && waitingOn) {
        await notify(db, [
          { userId: waitingOn, kind: 'waiting_on', itemId: item.id, actorId: principal.id },
        ])
      }
      await recordItemEvents(db, principal.id, item.id, snapshot)
      await audit(db, principal, 'item.commitment', item.team_id, item.id, body)
      return { item: await itemOut(item.id) }
    },
  )

  /** "Still accurate": the status has not changed, and someone has checked. */
  app.post<{ Params: { id: string } }>('/core/items/:id/confirm', async (request, reply) => {
    const ok = await access(request, reply, request.params.id, 'item.edit')
    if (!ok) return
    await db.query('UPDATE work_items SET confirmed_at = now() WHERE id = $1', [ok.item.id])
    await audit(db, ok.principal, 'item.confirm', ok.item.team_id, ok.item.id)
    return { item: await itemOut(ok.item.id) }
  })

  /** Open items that are waiting on the caller, oldest wait first. */
  app.get('/core/me/waiting', async (request, reply) => {
    const principal = await principalOr401(request, reply)
    if (!principal) return
    const rows = await db.query<CoreItemRow>(
      `${ITEM_SELECT} WHERE w.deleted_at IS NULL AND w.waiting_on = $1 AND w.team_id = ANY($2)
         AND s.stage_type <> 'done' ORDER BY w.waiting_since NULLS LAST, w.seq`,
      [principal.id, await visibleTeamIds(principal)],
    )
    return { items: rows.map(toCoreItem) }
  })

  /* ---------- Decision log ---------- */

  app.get<{ Params: { id: string } }>('/core/items/:id/decisions', async (request, reply) => {
    const ok = await access(request, reply, request.params.id, null)
    if (!ok) return
    const rows = await db.query<DecisionRow>(
      `${DECISION_SELECT} AND d.item_id = $1 ORDER BY d.decided_on DESC, d.created_at DESC`,
      [ok.item.id],
    )
    const team = { id: ok.item.team_id, isPrivate: ok.item.is_private }
    return {
      decisions: rows.map(decisionOut),
      canAdd: decide(ok.principal, 'item.edit', { team }).allowed,
    }
  })

  app.post<{
    Params: { id: string }
    Body: { title: string; reason?: string; decidedBy?: string; decidedOn?: string }
  }>(
    '/core/items/:id/decisions',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['title'],
          properties: {
            title: { type: 'string', minLength: 1, maxLength: COMMITMENT_LIMITS.decisionTitle },
            reason: { type: 'string', maxLength: COMMITMENT_LIMITS.decisionReason },
            decidedBy: { type: 'string', maxLength: 64 },
            decidedOn: { type: 'string', format: 'date' },
          },
        },
      },
    },
    async (request, reply) => {
      const ok = await access(request, reply, request.params.id, 'item.edit')
      if (!ok) return
      const { item, principal } = ok
      const title = request.body.title.trim()
      if (!title) return reply.code(400).send({ error: 'title_required' })
      const decidedBy = request.body.decidedBy ?? principal.id
      const [user] = await db.query('SELECT 1 FROM users WHERE id = $1', [decidedBy])
      if (!user) return reply.code(400).send({ error: 'unknown_user' })
      const id = randomUUID()
      await db.query(
        `INSERT INTO decisions (id, item_id, team_id, project_id, title, reason, decided_by, decided_on, created_by)
         VALUES ($1, $2, $3, $4, $5, NULLIF(btrim($6::text), ''), $7, COALESCE($8::date, current_date), $9)`,
        [
          id,
          item.id,
          item.team_id,
          item.project_id,
          title,
          request.body.reason ?? null,
          decidedBy,
          request.body.decidedOn ?? null,
          principal.id,
        ],
      )
      await audit(db, principal, 'decision.record', item.team_id, item.id, {
        decisionId: id,
        title,
      })
      const [row] = await db.query<DecisionRow>(`${DECISION_SELECT} AND d.id = $1`, [id])
      return reply.code(201).send({ decision: row ? decisionOut(row) : null })
    },
  )

  /** Soft delete: the row stays for the audit trail. */
  app.delete<{ Params: { id: string } }>('/core/decisions/:id', async (request, reply) => {
    const principal = await principalOr401(request, reply)
    if (!principal) return
    const [row] = await db.query<{
      id: string
      item_id: string
      team_id: string
      is_private: boolean
    }>(
      `SELECT d.id, d.item_id, d.team_id, t.is_private FROM decisions d JOIN teams t ON t.id = d.team_id
       WHERE d.id = $1 AND d.deleted_at IS NULL`,
      [request.params.id],
    )
    const team = row ? { id: row.team_id, isPrivate: row.is_private } : null
    if (!row || !team || !decide(principal, 'item.view', { team }).allowed)
      return reply.code(404).send({ error: 'not_found' })
    if (!decide(principal, 'item.edit', { team }).allowed)
      return reply.code(403).send({ error: 'forbidden' })
    await db.query('UPDATE decisions SET deleted_at = now() WHERE id = $1', [row.id])
    await audit(db, principal, 'decision.remove', row.team_id, row.item_id, { decisionId: row.id })
    return { ok: true }
  })

  /** A project's decisions, from the teams the caller can see. */
  app.get<{ Params: { id: string } }>('/core/projects/:id/decisions', async (request, reply) => {
    const principal = await principalOr401(request, reply)
    if (!principal) return
    const [project] = await db.query(
      'SELECT 1 FROM projects WHERE id = $1 AND deleted_at IS NULL',
      [request.params.id],
    )
    if (!project) return reply.code(404).send({ error: 'not_found' })
    const rows = await db.query<DecisionRow>(
      `${DECISION_SELECT} AND w.project_id = $1 AND d.team_id = ANY($2)
       ORDER BY d.decided_on DESC, d.created_at DESC`,
      [request.params.id, await visibleTeamIds(principal)],
    )
    return { decisions: rows.map(decisionOut) }
  })
}

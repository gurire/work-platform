/**
 * The weekly briefing and the capacity check (specs/briefing.md, DRAFT). Both are worked out
 * from what is already stored; nothing here writes.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  BRIEFING_DAYS,
  buildBriefing,
  decide,
  progressOf,
  type BriefItem,
  type UserPrincipal,
} from '@wm/shared'
import type { Db } from '../db/db.js'
import { resolvePrincipal } from '../principal.js'
import { ITEM_SELECT, toCoreItem, type CoreItemRow } from './core.js'
import { iso } from './items.js'

interface TeamRow {
  id: string
  name: string
  is_private: boolean
  estimate_unit: 'hours' | 'points'
  weekly_capacity: number
}

/** Lists in a briefing are cut to this many rows; the counts stay complete. */
const LIST_CAP = 15

const day = (value: string | Date): string =>
  typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10)

export function registerBriefRoutes(
  app: FastifyInstance,
  { db, devAuth }: { db: Db; devAuth: boolean },
): void {
  async function who(request: FastifyRequest, reply: FastifyReply) {
    const principal = await resolvePrincipal(db, request, devAuth)
    if (!principal) void reply.code(401).send({ error: 'unauthenticated' })
    return principal
  }

  async function visibleTeams(principal: UserPrincipal): Promise<TeamRow[]> {
    const teams = await db.query<TeamRow>(
      'SELECT id, name, is_private, estimate_unit, weekly_capacity FROM teams ORDER BY name',
    )
    return teams.filter(
      (t) =>
        decide(principal, 'item.view', { team: { id: t.id, isPrivate: t.is_private } }).allowed,
    )
  }

  /** Today in India time, the same clock the workload view uses. */
  async function today(): Promise<string> {
    const [row] = await db.query<{ d: string | Date }>(
      "SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d",
    )
    return day(row?.d ?? new Date())
  }

  /* ---------- Weekly briefing ---------- */

  app.get<{ Querystring: { projectId?: string; teamId?: string } }>(
    '/core/briefing',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            projectId: { type: 'string', maxLength: 64 },
            teamId: { type: 'string', maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await who(request, reply)
      if (!principal) return
      const { projectId, teamId } = request.query
      if ((projectId ? 1 : 0) + (teamId ? 1 : 0) !== 1)
        return reply.code(400).send({ error: 'one_scope_required' })
      const teams = await visibleTeams(principal)
      const teamIds = teams.map((t) => t.id)

      let scope: { kind: 'project' | 'team'; id: string; name: string }
      let rows: CoreItemRow[]
      if (projectId) {
        const [project] = await db.query<{ id: string; name: string }>(
          'SELECT id, name FROM projects WHERE id = $1 AND deleted_at IS NULL',
          [projectId],
        )
        if (!project) return reply.code(404).send({ error: 'not_found' })
        scope = { kind: 'project', id: project.id, name: project.name }
        rows = await db.query<CoreItemRow>(
          `${ITEM_SELECT} WHERE w.deleted_at IS NULL AND w.project_id = $1 AND w.team_id = ANY($2)`,
          [project.id, teamIds],
        )
      } else {
        const team = teams.find((t) => t.id === teamId)
        if (!team) return reply.code(404).send({ error: 'not_found' })
        scope = { kind: 'team', id: team.id, name: team.name }
        rows = await db.query<CoreItemRow>(
          `${ITEM_SELECT} WHERE w.deleted_at IS NULL AND w.team_id = $1`,
          [team.id],
        )
      }

      const times = await db.query<{
        id: string
        created_at: string | Date
        entered_at: string | Date | null
      }>(
        `SELECT w.id, w.created_at, h.entered_at FROM work_items w
         LEFT JOIN stage_history h ON h.item_id = w.id AND h.left_at IS NULL
         WHERE w.id = ANY($1)`,
        [rows.map((r) => r.id)],
      )
      const timeOf = new Map(times.map((t) => [t.id, t]))
      const items = rows.map(toCoreItem)
      const brief: BriefItem[] = items.map((i) => {
        const t = timeOf.get(i.id)
        const created = iso(t?.created_at ?? new Date())
        return {
          id: i.id,
          stageType: i.stageType,
          doneOutcome: i.doneOutcome,
          dueOn: i.dueOn,
          enteredAt: t?.entered_at ? iso(t.entered_at) : created,
          createdAt: created,
          confirmedAt: i.confirmedAt,
          waitingOn: i.waitingOn,
          waitingSince: i.waitingSince,
        }
      })
      const todayIso = await today()
      const groups = buildBriefing(brief, Date.now(), todayIso)
      const byId = new Map(items.map((i) => [i.id, i]))
      const list = (ids: readonly string[]) =>
        ids.slice(0, LIST_CAP).flatMap((id) => byId.get(id) ?? [])

      const decisions = await db.query<{
        id: string
        item_key: string
        title: string
        reason: string | null
        decided_by: string
        decided_on: string | Date
      }>(
        `SELECT d.id, w.key AS item_key, d.title, d.reason, d.decided_by, d.decided_on
         FROM decisions d JOIN work_items w ON w.id = d.item_id
         WHERE d.deleted_at IS NULL AND w.deleted_at IS NULL AND w.id = ANY($1)
           AND d.decided_on >= $2::date - $3::int
         ORDER BY d.decided_on DESC, d.created_at DESC`,
        [rows.map((r) => r.id), todayIso, BRIEFING_DAYS],
      )
      const from = new Date(`${todayIso}T00:00:00Z`)
      from.setUTCDate(from.getUTCDate() - BRIEFING_DAYS)

      return {
        scope,
        from: from.toISOString().slice(0, 10),
        to: todayIso,
        status: groups.status,
        counts: {
          open: groups.open,
          finished: groups.finished.length,
          cancelled: groups.cancelled.length,
          moved: groups.moved.length,
          added: groups.added.length,
          overdue: groups.overdue.length,
          dueSoon: groups.dueSoon.length,
          stale: groups.stale.length,
          waiting: groups.waiting.length,
        },
        progress: progressOf(
          items
            .filter((i) => i.parentId === null)
            .map((i) => ({ type: i.stageType, outcome: i.doneOutcome })),
        ),
        finished: list(groups.finished),
        moved: list(groups.moved),
        overdue: list(groups.overdue),
        dueSoon: list(groups.dueSoon),
        stale: list(groups.stale),
        waiting: list(groups.waiting),
        decisions: decisions.map((d) => ({
          id: d.id,
          itemKey: d.item_key,
          title: d.title,
          reason: d.reason,
          decidedBy: d.decided_by,
          decidedOn: day(d.decided_on),
        })),
      }
    },
  )

  /* ---------- Capacity check for one item ---------- */

  /**
   * The owner's planned load in the week the item is due, counted the way the workload view
   * counts it: open items by due date, late ones in the current week, weeks from Monday.
   */
  app.get<{ Params: { id: string } }>('/core/items/:id/capacity', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    const teams = await visibleTeams(principal)
    const [item] = await db.query<{
      id: string
      team_id: string
      assignee_id: string | null
      due_on: string | Date | null
    }>(
      `SELECT id, team_id, assignee_id, due_on FROM work_items
       WHERE (id = $1 OR key = $1) AND deleted_at IS NULL`,
      [request.params.id],
    )
    if (!item || !teams.some((t) => t.id === item.team_id))
      return reply.code(404).send({ error: 'not_found' })
    if (!item.assignee_id || !item.due_on) return { capacity: null }

    const teamIds = teams.map((t) => t.id)
    const [week] = await db.query<{ monday: string | Date; load: number; items: number }>(
      `WITH t AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today),
            wk AS (SELECT date_trunc('week', GREATEST($2::date, t.today))::date AS monday FROM t)
       SELECT wk.monday,
         COALESCE(sum(COALESCE(w.estimate, 0)), 0)::int AS load, count(w.id)::int AS items
       FROM wk CROSS JOIN t
       LEFT JOIN (work_items w JOIN stages s ON s.team_id = w.team_id AND s.key = w.status_id)
         ON w.deleted_at IS NULL AND w.assignee_id = $1 AND s.stage_type <> 'done'
        AND w.due_on IS NOT NULL AND w.team_id = ANY($3)
        AND GREATEST(w.due_on, t.today) >= wk.monday AND GREATEST(w.due_on, t.today) < wk.monday + 7
       GROUP BY wk.monday`,
      [item.assignee_id, day(item.due_on), teamIds],
    )
    const members = await db.query<{ team_id: string }>(
      'SELECT team_id FROM team_members WHERE user_id = $1 AND team_id = ANY($2)',
      [item.assignee_id, teamIds],
    )
    // The same team the workload view uses for this person: their first by name.
    const team = teams.find((t) => members.some((m) => m.team_id === t.id)) ?? teams[0]
    const capacity = team?.weekly_capacity ?? 30
    const load = week?.load ?? 0
    return {
      capacity: {
        ownerId: item.assignee_id,
        weekStart: day(week?.monday ?? item.due_on),
        load,
        capacity,
        unit: team?.estimate_unit ?? 'hours',
        over: Math.max(0, load - capacity),
        items: week?.items ?? 0,
      },
    }
  })
}

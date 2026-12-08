/**
 * The Items list (specs/items-list.md, DRAFT): one filtered, sorted, paged list across every
 * team the reader can see, with counts for the status strip and for each filter's options.
 */
import type { FastifyInstance } from 'fastify'
import {
  applyItemFilters,
  itemFiltersToQuery,
  VIEW_EXPORT_ROWS,
  decide,
  ITEMS_PAGE_SIZE,
  parseItemFilters,
  priorityName,
  type FilterRow,
  type ItemFilters,
  type UserPrincipal,
  type StageType,
} from '@wm/shared'
import type { Db } from '../db/db.js'
import { resolvePrincipal } from '../principal.js'
import { ITEM_SELECT, toCoreItem, type CoreItemRow } from './core.js'
import { audit, iso } from './items.js'
import { csvCell } from './export.js'
import { enabledFields } from './item-fields.js'

interface LightRow {
  id: string
  key: string
  title: string
  team_id: string
  stage_type: StageType
  stage_name: string
  done_outcome: string | null
  entered_at: string | Date | null
  kind: string
  assignee_id: string | null
  priority: unknown
  project_id: string | null
  labels: string[]
  due_on: string | Date | null
  created_at: string | Date
  updated_at: string | Date
  waiting_on: string | null
  confirmed_at: string | Date | null
  comments: number
  files: number
  fields: Record<string, unknown> | null
}

const day = (value: string | Date): string =>
  typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10)

/** % and _ mean "anything" in a LIKE pattern; typed by a person they are just characters. */
const likeEscape = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`)

/**
 * Everything the reader can see that matches, in order, with the counts. `rows` are the facts
 * about every visible item, for callers that count the matches themselves (dashboards).
 */
export async function findItems(db: Db, principal: UserPrincipal, filters: ItemFilters) {
  const teams = (
    await db.query<{ id: string; name: string; is_private: boolean }>(
      'SELECT id, name, is_private FROM teams',
    )
  ).filter(
    (t) => decide(principal, 'item.view', { team: { id: t.id, isPrivate: t.is_private } }).allowed,
  )
  const params: unknown[] = [teams.map((t) => t.id)]
  let search = ''
  if (filters.q) {
    params.push(`%${likeEscape(filters.q)}%`)
    search = ` AND (w.title ILIKE $2 OR w.key ILIKE $2 OR w.description ILIKE $2
      OR EXISTS (SELECT 1 FROM item_key_aliases a WHERE a.item_id = w.id AND a.key ILIKE $2))`
  }
  const light = await db.query<LightRow>(
    `SELECT w.id, w.key, w.title, w.team_id, s.stage_type, s.name AS stage_name, s.done_outcome, w.kind,
            (SELECT max(h.entered_at) FROM stage_history h
              WHERE h.item_id = w.id AND h.left_at IS NULL) AS entered_at,
            w.assignee_id,
            w.fields->'priority' AS priority, w.project_id, w.labels, w.due_on, w.created_at,
            w.updated_at, w.waiting_on, w.fields, GREATEST(w.confirmed_at, (SELECT max(h.entered_at) FROM stage_history h
              WHERE h.item_id = w.id AND h.left_at IS NULL)) AS confirmed_at,
            COALESCE(c.n, 0)::int AS comments, COALESCE(a.n, 0)::int AS files
     FROM work_items w
     JOIN stages s ON s.team_id = w.team_id AND s.key = w.status_id
     LEFT JOIN (SELECT item_id, count(*) AS n FROM comments WHERE deleted_at IS NULL GROUP BY item_id) c
       ON c.item_id = w.id
     LEFT JOIN (SELECT item_id, count(*) AS n FROM attachments WHERE deleted_at IS NULL GROUP BY item_id) a
       ON a.item_id = w.id
     WHERE w.deleted_at IS NULL AND w.team_id = ANY($1)${search}`,
    params,
  )
  const rows: FilterRow[] = light.map((r) => ({
    id: r.id,
    key: r.key,
    title: r.title,
    teamId: r.team_id,
    stageType: r.stage_type,
    ownerId: r.assignee_id,
    priority: priorityName(r.priority),
    projectId: r.project_id,
    labels: r.labels ?? [],
    dueOn: r.due_on === null ? null : day(r.due_on),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    comments: r.comments,
    files: r.files,
    waitingOn: r.waiting_on,
    confirmedAt: r.confirmed_at === null ? null : iso(r.confirmed_at),
    fields: r.fields ?? {},
    status: r.stage_name,
    kind: r.kind,
    // Finished means it sits in a Done stage that is not "cancelled"; the time is when it got there.
    doneAt:
      r.stage_type === 'done' && r.done_outcome !== 'cancelled' && r.entered_at !== null
        ? iso(r.entered_at)
        : null,
  }))

  const [clock] = await db.query<{ d: string | Date }>(
    "SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d",
  )
  const people =
    filters.sort === 'owner'
      ? new Map(
          (await db.query<{ id: string; name: string }>('SELECT id, name FROM users')).map((u) => [
            u.id,
            u.name,
          ]),
        )
      : new Map<string, string>()
  const teamName = new Map(teams.map((t) => [t.id, t.name]))
  // Only fields of teams the reader can see can be filtered on or listed.
  const fields = await enabledFields(
    db,
    teams.map((t) => t.id),
  )
  const result = applyItemFilters(rows, filters, {
    today: day(clock?.d ?? new Date()),
    now: Date.now(),
    me: principal.id,
    fieldTypes: Object.fromEntries(fields.map((f) => [f.key, f.type])),
    nameOf: (kind, id) => (kind === 'team' ? teamName.get(id) : people.get(id)) ?? id,
  })
  return { result, fields, teams, rows }
}

export function registerListRoutes(
  app: FastifyInstance,
  { db, devAuth }: { db: Db; devAuth: boolean },
): void {
  const find = (principal: UserPrincipal, filters: ItemFilters) => findItems(db, principal, filters)

  app.get<{ Querystring: Record<string, string> }>('/core/items', async (request, reply) => {
    const principal = await resolvePrincipal(db, request, devAuth)
    if (!principal) return reply.code(401).send({ error: 'unauthenticated' })
    const filters = parseItemFilters(request.query)
    const { result, fields } = await find(principal, filters)
    const pages = Math.max(1, Math.ceil(result.total / ITEMS_PAGE_SIZE))
    const page = Math.min(filters.page, pages)
    const pageIds = result.ids.slice((page - 1) * ITEMS_PAGE_SIZE, page * ITEMS_PAGE_SIZE)
    const full = pageIds.length
      ? await db.query<CoreItemRow>(`${ITEM_SELECT} WHERE w.id = ANY($1)`, [pageIds])
      : []
    const byId = new Map(full.map((r) => [r.id, toCoreItem(r)]))
    return {
      items: pageIds.flatMap((id) => byId.get(id) ?? []),
      total: result.total,
      page,
      pages,
      pageSize: ITEMS_PAGE_SIZE,
      strip: result.strip,
      facets: result.facets,
      fields,
      fieldFacets: result.fieldFacets,
      missingIds: result.missingIds,
    }
  })

  /** "Export this view": every matching item as CSV, in the list's order. */
  app.get<{ Querystring: Record<string, string> }>('/core/items-export', async (request, reply) => {
    const principal = await resolvePrincipal(db, request, devAuth)
    if (!principal) return reply.code(401).send({ error: 'unauthenticated' })
    const filters = parseItemFilters(request.query)
    const { result, fields, teams } = await find(principal, filters)
    const ids = result.ids.slice(0, VIEW_EXPORT_ROWS)
    const rows = ids.length
      ? await db.query<CoreItemRow>(`${ITEM_SELECT} WHERE w.id = ANY($1)`, [ids])
      : []
    const byId = new Map(rows.map((r) => [r.id, toCoreItem(r)]))
    const names = async (sql: string) =>
      new Map((await db.query<{ id: string; name: string }>(sql)).map((r) => [r.id, r.name]))
    const users = await names('SELECT id, name FROM users')
    const projects = await names('SELECT id, name FROM projects')
    const stages = await names("SELECT team_id || '/' || key AS id, name FROM stages")
    const teamName = new Map(teams.map((t) => [t.id, t.name]))
    // The field columns on screen come along; the built-in ones are always all there.
    const extra = fields.filter((f) => filters.cols.includes(`cf.${f.key}`))
    const head = [
      'Key',
      'Title',
      'Team',
      'Stage',
      'Status type',
      'Owner',
      'Priority',
      'Due',
      'Estimate',
      'Labels',
      'Project',
      'Next step',
      'Updated',
      ...extra.map((f) => f.label),
    ]
    const lines = [head.map(csvCell).join(',')]
    for (const id of ids) {
      const item = byId.get(id)
      if (!item) continue
      lines.push(
        [
          item.key,
          item.title,
          teamName.get(item.teamId) ?? item.teamId,
          stages.get(`${item.teamId}/${item.stageKey}`) ?? item.stageKey,
          item.stageType,
          item.assigneeId ? (users.get(item.assigneeId) ?? item.assigneeId) : '',
          item.priority === 'none' ? '' : item.priority,
          item.dueOn ?? '',
          item.estimate ?? '',
          item.labels.join('; '),
          item.projectId ? (projects.get(item.projectId) ?? '') : '',
          item.nextStep ?? '',
          item.updatedAt,
          ...extra.map((f) => {
            const value = item.fields[f.key]
            if (f.type === 'person' && typeof value === 'string') return users.get(value) ?? value
            return Array.isArray(value) ? value.join('; ') : (value ?? '')
          }),
        ]
          .map(csvCell)
          .join(','),
      )
    }
    await audit(db, principal, 'item.export', null, null, {
      format: 'csv',
      scope: 'view',
      query: itemFiltersToQuery(filters),
      rows: lines.length - 1,
    })
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header(
        'content-disposition',
        `attachment; filename="work-platform-view-${new Date().toISOString().slice(0, 10)}.csv"`,
      )
      .header('x-total-count', String(result.total))
      .send(`\uFEFF${lines.join('\r\n')}`)
  })
}

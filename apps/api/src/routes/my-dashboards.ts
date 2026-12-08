/**
 * Dashboards people build (docs/dashboards-plan.md): named pages of widgets, each counting the
 * items an Items list filter matches.
 *
 * Every number is worked out for the person asking, through the same permission layer and the
 * same filter as the Items list (`findItems`), so a dashboard can never show, or let someone
 * work out, anything about an item they cannot see.
 *
 * Who may do what uses actions the permission layer already has:
 * - create: anyone allowed `team.config.edit` on some team (team admins and org admins);
 * - change or delete: the creator, and anyone allowed `org.config.edit` (org admins);
 * - open: the creator, and everyone once it is shared.
 */
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  countBy,
  createdVsDone,
  DASH_DATES,
  DASH_DIMENSIONS,
  DASH_LIMITS,
  DASH_PERIODS,
  decide,
  DATE_LABEL,
  DIMENSION_LABEL,
  drillQuery,
  isDashDimension,
  itemFiltersToQuery,
  NO_VALUE,
  OTHER,
  parseItemFilters,
  periodQuery,
  periodsFor,
  pivot,
  trend,
  WIDGET_KINDS,
  type DashDate,
  type DashDimension,
  type DashPeriod,
  type FilterRow,
  type UserPrincipal,
  type WidgetKind,
} from '@wm/shared'
import type { Db } from '../db/db.js'
import { resolvePrincipal } from '../principal.js'
import { findItems } from './list.js'

interface DashboardRow {
  id: string
  owner_id: string
  name: string
  shared: boolean
}

interface WidgetRow {
  id: string
  dashboard_id: string
  position: number
  width: number
  title: string
  kind: WidgetKind
  query: string
  settings: Record<string, unknown> | null
}

type Settings = {
  by?: string
  chart?: string
  rows?: string
  cols?: string
  /** For the charts over time: weeks or months, how many, which date, and a running total. */
  period?: DashPeriod
  span?: number
  date?: DashDate
  cumulative?: boolean
}

/** Field types whose values can be counted and opened as a filter. */
const COUNTABLE = ['pick_one', 'pick_many', 'person']

const title = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

const widgetBody = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string', minLength: 1, maxLength: DASH_LIMITS.title },
    kind: { type: 'string', enum: [...WIDGET_KINDS] },
    width: { type: 'integer', enum: [1, 2] },
    query: { type: 'string', maxLength: 4000 },
    position: { type: 'integer', minimum: 0, maximum: 100 },
    settings: {
      type: 'object',
      additionalProperties: false,
      properties: {
        by: { type: 'string', maxLength: 60 },
        chart: { type: 'string', enum: ['pie', 'bars', 'columns'] },
        period: { type: 'string', enum: [...DASH_PERIODS] },
        span: { type: 'integer', minimum: 2, maximum: DASH_LIMITS.periods },
        date: { type: 'string', enum: [...DASH_DATES] },
        cumulative: { type: 'boolean' },
        rows: { type: 'string', maxLength: 60 },
        cols: { type: 'string', maxLength: 60 },
      },
    },
  },
} as const

export function registerMyDashboardRoutes(
  app: FastifyInstance,
  { db, devAuth }: { db: Db; devAuth: boolean },
): void {
  async function who(request: FastifyRequest, reply: FastifyReply) {
    const principal = await resolvePrincipal(db, request, devAuth)
    if (!principal) void reply.code(401).send({ error: 'unauthenticated' })
    return principal
  }

  /** Leads: team admins and org admins. */
  async function canCreate(principal: UserPrincipal): Promise<boolean> {
    if (decide(principal, 'org.config.edit', {}).allowed) return true
    const teams = await db.query<{ id: string; is_private: boolean }>(
      'SELECT id, is_private FROM teams',
    )
    return teams.some(
      (t) =>
        decide(principal, 'team.config.edit', { team: { id: t.id, isPrivate: t.is_private } })
          .allowed,
    )
  }
  const canManage = (principal: UserPrincipal, d: DashboardRow) =>
    d.owner_id === principal.id || decide(principal, 'org.config.edit', {}).allowed
  const canOpen = (principal: UserPrincipal, d: DashboardRow) =>
    d.shared || d.owner_id === principal.id

  async function dashboard(id: string): Promise<DashboardRow | undefined> {
    const [row] = await db.query<DashboardRow>(
      'SELECT id, owner_id, name, shared FROM dashboards WHERE id = $1',
      [id],
    )
    return row
  }

  /** What a reader may count by: the built-in fields, and the pick and person fields they see. */
  async function dimensionsFor(principal: UserPrincipal) {
    const { fields } = await findItems(db, principal, parseItemFilters(''))
    return [
      ...DASH_DIMENSIONS.map((value) => ({
        value: value as string,
        label: DIMENSION_LABEL[value],
      })),
      ...fields
        .filter((f) => COUNTABLE.includes(f.type))
        .map((f) => ({ value: `cf.${f.key}`, label: f.label })),
    ]
  }

  /** Why a widget cannot be made as asked, or null when it can. */
  function settingsProblem(kind: WidgetKind, settings: Settings, allowed: Set<string>) {
    const ok = (dim: string | undefined) => isDashDimension(dim) && allowed.has(dim)
    if (kind === 'breakdown' && !ok(settings.by)) return 'choose_a_field'
    if (kind === 'pivot' && (!ok(settings.rows) || !ok(settings.cols))) return 'choose_two_fields'
    if (kind === 'pivot' && settings.rows === settings.cols) return 'choose_two_different_fields'
    // A trend is one line unless a field is chosen to split it by.
    if (kind === 'trend' && settings.by !== undefined && settings.by !== '' && !ok(settings.by))
      return 'choose_a_field'
    return null
  }

  /** The numbers behind one widget, for this reader. */
  async function widgetData(
    principal: UserPrincipal,
    kind: WidgetKind,
    query: string,
    settings: Settings,
  ) {
    const filters = parseItemFilters(query)
    const clean = itemFiltersToQuery({ ...filters, page: 1 })
    const { result, rows, fields, teams } = await findItems(db, principal, filters)
    const byId = new Map(rows.map((r) => [r.id, r]))
    const matched = result.ids.flatMap((id): FilterRow[] => {
      const row = byId.get(id)
      return row ? [row] : []
    })

    const names = async (sql: string) =>
      new Map((await db.query<{ id: string; name: string }>(sql)).map((r) => [r.id, r.name]))
    const users = await names('SELECT id, name FROM users')
    const projects = await names('SELECT id, name FROM projects')
    const teamName = new Map(teams.map((t) => [t.id, t.name]))
    const fieldOf = new Map(fields.map((f) => [f.key, f]))
    const label = (dim: DashDimension, value: string): string => {
      if (value === OTHER) return 'Other'
      if (dim === 'owner') return value === NO_VALUE ? 'No owner' : (users.get(value) ?? 'Someone')
      if (dim === 'project')
        return value === NO_VALUE ? 'No project' : (projects.get(value) ?? 'A project')
      if (dim === 'team') return teamName.get(value) ?? value
      if (dim === 'priority') return value === 'none' ? 'No priority' : title(value)
      if (dim === 'stageType') return title(value)
      if (value === NO_VALUE) return 'None'
      if (dim === 'kind') return title(value)
      if (dim.startsWith('cf.') && fieldOf.get(dim.slice(3))?.type === 'person')
        return users.get(value) ?? 'Someone'
      return value
    }

    if (kind === 'number') return { total: matched.length, query: clean }
    if (kind === 'breakdown') {
      const by = settings.by as DashDimension
      return {
        total: matched.length,
        query: clean,
        buckets: countBy(matched, by).map((b) => ({
          value: b.value,
          label: label(by, b.value),
          count: b.count,
          query: drillQuery(clean, [{ dim: by, value: b.value }]),
        })),
      }
    }
    if (kind === 'pivot') {
      const rowDim = settings.rows as DashDimension
      const colDim = settings.cols as DashDimension
      const p = pivot(matched, rowDim, colDim)
      return {
        total: p.total,
        query: clean,
        cols: p.cols.map((c) => ({
          value: c.value,
          label: label(colDim, c.value),
          total: c.total,
          query: drillQuery(clean, [{ dim: colDim, value: c.value }]),
        })),
        rows: p.rows.map((r) => ({
          value: r.value,
          label: label(rowDim, r.value),
          total: r.total,
          query: drillQuery(clean, [{ dim: rowDim, value: r.value }]),
          cells: r.cells.map((count, j) => ({
            count,
            query:
              count === 0
                ? null
                : drillQuery(clean, [
                    { dim: rowDim, value: r.value },
                    { dim: colDim, value: p.cols[j]!.value },
                  ]),
          })),
        })),
      }
    }
    if (kind === 'created_done' || kind === 'trend') {
      const period: DashPeriod = settings.period ?? 'week'
      const date: DashDate = kind === 'trend' ? (settings.date ?? 'created') : 'created'
      const span = settings.span ?? (period === 'week' ? 26 : 12)
      const [clock] = await db.query<{ d: string | Date }>(
        "SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d",
      )
      const today =
        typeof clock?.d === 'string'
          ? clock.d.slice(0, 10)
          : (clock?.d ?? new Date()).toISOString().slice(0, 10)
      // Due dates lie ahead as well as behind, so that chart looks both ways.
      const periods = periodsFor(today, period, span, date === 'due')
      const month = new Intl.DateTimeFormat('en-GB', {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
      const day = new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      })
      const stamp = (key: string) =>
        (period === 'month' ? month : day).format(Date.parse(`${key}T00:00:00Z`))
      const head = periods.map((key) => ({ key, label: stamp(key) }))
      if (kind === 'created_done') {
        const counts = createdVsDone(matched, periods, period)
        return {
          total: matched.length,
          query: clean,
          period,
          periods: head,
          series: [
            {
              value: 'created',
              label: 'Created',
              total: counts.reduce((sum, c) => sum + c.created, 0),
              counts: counts.map((c) => c.created),
              queries: periods.map((key) => periodQuery(clean, 'created', key, period)),
            },
            {
              value: 'done',
              label: 'Finished',
              total: counts.reduce((sum, c) => sum + c.done, 0),
              counts: counts.map((c) => c.done),
              queries: periods.map((key) => periodQuery(clean, 'done', key, period)),
            },
          ],
        }
      }
      const by = settings.by ? (settings.by as DashDimension) : undefined
      const lines = trend(matched, periods, period, date, by)
      return {
        total: lines.reduce((sum, l) => sum + l.total, 0),
        query: clean,
        period,
        periods: head,
        series: lines.map((l) => ({
          value: l.value,
          label: by ? label(by, l.value) : DATE_LABEL[date],
          total: l.total,
          counts: l.counts,
          queries: periods.map((key) =>
            periodQuery(clean, date, key, period, by ? { dim: by, value: l.value } : undefined),
          ),
        })),
      }
    }
    return {
      total: matched.length,
      query: clean,
      items: matched.slice(0, DASH_LIMITS.listRows).map((r) => ({
        key: r.key,
        title: r.title,
        stage: r.status ?? '',
        stageType: r.stageType,
        owner: r.ownerId ? (users.get(r.ownerId) ?? null) : null,
      })),
    }
  }

  /* ---------- Dashboards ---------- */

  app.get('/core/dashboards', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    const rows = await db.query<DashboardRow & { widgets: number; owner: string }>(
      `SELECT d.id, d.owner_id, d.name, d.shared, u.name AS owner,
              (SELECT count(*)::int FROM dashboard_widgets w WHERE w.dashboard_id = d.id) AS widgets
       FROM dashboards d JOIN users u ON u.id = d.owner_id
       WHERE d.owner_id = $1 OR d.shared ORDER BY lower(d.name), d.id`,
      [principal.id],
    )
    return {
      canCreate: await canCreate(principal),
      dashboards: rows.map((d) => ({
        id: d.id,
        name: d.name,
        shared: d.shared,
        mine: d.owner_id === principal.id,
        owner: d.owner,
        widgets: d.widgets,
        canEdit: canManage(principal, d),
      })),
    }
  })

  app.get('/core/dashboard-fields', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    return { fields: await dimensionsFor(principal) }
  })

  app.post<{ Body: { name: string; shared?: boolean } }>(
    '/core/dashboards',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['name'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: DASH_LIMITS.name },
            shared: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await who(request, reply)
      if (!principal) return
      if (!(await canCreate(principal))) return reply.code(403).send({ error: 'forbidden' })
      const name = request.body.name.trim()
      if (!name) return reply.code(400).send({ error: 'name_required' })
      const [count] = await db.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM dashboards WHERE owner_id = $1',
        [principal.id],
      )
      if ((count?.n ?? 0) >= DASH_LIMITS.perPerson)
        return reply.code(409).send({ error: 'too_many_dashboards' })
      const id = randomUUID()
      await db.query(
        'INSERT INTO dashboards (id, owner_id, name, shared) VALUES ($1, $2, $3, $4)',
        [id, principal.id, name, request.body.shared === true],
      )
      return reply.code(201).send({ id, name, shared: request.body.shared === true })
    },
  )

  app.get<{ Params: { id: string } }>('/core/dashboards/:id', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    const d = await dashboard(request.params.id)
    // A private dashboard does not exist for anyone but its creator.
    if (!d || !canOpen(principal, d)) return reply.code(404).send({ error: 'not_found' })
    const widgets = await db.query<WidgetRow>(
      `SELECT id, dashboard_id, position, width, title, kind, query, settings
       FROM dashboard_widgets WHERE dashboard_id = $1 ORDER BY position, id`,
      [d.id],
    )
    const allowed = new Set((await dimensionsFor(principal)).map((f) => f.value))
    const out = []
    for (const w of widgets) {
      const settings = (w.settings ?? {}) as Settings
      const known = (WIDGET_KINDS as readonly string[]).includes(w.kind)
      // A widget built on a field this reader cannot see shows nothing, rather than a guess.
      const problem = known ? settingsProblem(w.kind, settings, allowed) : 'not_available_yet'
      out.push({
        id: w.id,
        title: w.title,
        kind: w.kind,
        width: w.width,
        query: w.query,
        settings,
        ...(problem
          ? { unavailable: problem }
          : { data: await widgetData(principal, w.kind, w.query, settings) }),
      })
    }
    return {
      id: d.id,
      name: d.name,
      shared: d.shared,
      mine: d.owner_id === principal.id,
      canEdit: canManage(principal, d),
      // Anyone who may create dashboards may take a copy of one they can open.
      canCopy: await canCreate(principal),
      widgets: out,
    }
  })

  app.patch<{ Params: { id: string }; Body: { name?: string; shared?: boolean } }>(
    '/core/dashboards/:id',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: DASH_LIMITS.name },
            shared: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await who(request, reply)
      if (!principal) return
      const d = await dashboard(request.params.id)
      if (!d || !canOpen(principal, d)) return reply.code(404).send({ error: 'not_found' })
      if (!canManage(principal, d)) return reply.code(403).send({ error: 'forbidden' })
      const name = request.body.name?.trim()
      if (request.body.name !== undefined && !name)
        return reply.code(400).send({ error: 'name_required' })
      await db.query(
        'UPDATE dashboards SET name = COALESCE($2, name), shared = COALESCE($3, shared), updated_at = now() WHERE id = $1',
        [d.id, name ?? null, request.body.shared ?? null],
      )
      return { ok: true }
    },
  )

  app.delete<{ Params: { id: string } }>('/core/dashboards/:id', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    const d = await dashboard(request.params.id)
    if (!d || !canOpen(principal, d)) return reply.code(404).send({ error: 'not_found' })
    if (!canManage(principal, d)) return reply.code(403).send({ error: 'forbidden' })
    await db.query('DELETE FROM dashboards WHERE id = $1', [d.id])
    return { ok: true }
  })

  /* ---------- Widgets ---------- */

  /** Try a widget before saving it. For people who may build dashboards. */
  /** A private copy for the person asking: the same widgets, theirs to change. */
  app.post<{ Params: { id: string } }>('/core/dashboards/:id/copy', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    const d = await dashboard(request.params.id)
    if (!d || !canOpen(principal, d)) return reply.code(404).send({ error: 'not_found' })
    if (!(await canCreate(principal))) return reply.code(403).send({ error: 'forbidden' })
    const [count] = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM dashboards WHERE owner_id = $1',
      [principal.id],
    )
    if ((count?.n ?? 0) >= DASH_LIMITS.perPerson)
      return reply.code(409).send({ error: 'too_many_dashboards' })
    const id = randomUUID()
    const name = `Copy of ${d.name}`.slice(0, DASH_LIMITS.name)
    await db.query(
      'INSERT INTO dashboards (id, owner_id, name, shared) VALUES ($1, $2, $3, false)',
      [id, principal.id, name],
    )
    const widgets = await db.query<WidgetRow>(
      `SELECT id, dashboard_id, position, width, title, kind, query, settings
       FROM dashboard_widgets WHERE dashboard_id = $1 ORDER BY position, id`,
      [d.id],
    )
    for (const [position, w] of widgets.entries())
      await db.query(
        `INSERT INTO dashboard_widgets (id, dashboard_id, position, width, title, kind, query, settings)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [
          randomUUID(),
          id,
          position,
          w.width,
          w.title,
          w.kind,
          w.query,
          JSON.stringify(w.settings ?? {}),
        ],
      )
    return reply.code(201).send({ id, name })
  })

  /** Puts the widgets in the order given: every widget of the dashboard, once each. */
  app.put<{ Params: { id: string }; Body: { ids: string[] } }>(
    '/core/dashboards/:id/order',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['ids'],
          properties: {
            ids: {
              type: 'array',
              maxItems: DASH_LIMITS.widgets,
              items: { type: 'string', maxLength: 80 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await who(request, reply)
      if (!principal) return
      const d = await dashboard(request.params.id)
      if (!d || !canOpen(principal, d)) return reply.code(404).send({ error: 'not_found' })
      if (!canManage(principal, d)) return reply.code(403).send({ error: 'forbidden' })
      const have = await db.query<{ id: string }>(
        'SELECT id FROM dashboard_widgets WHERE dashboard_id = $1',
        [d.id],
      )
      const ids = request.body.ids
      const known = new Set(have.map((w) => w.id))
      if (
        ids.length !== known.size ||
        new Set(ids).size !== ids.length ||
        !ids.every((i) => known.has(i))
      )
        return reply.code(400).send({ error: 'order_must_list_every_widget_once' })
      for (const [position, widgetId] of ids.entries())
        await db.query('UPDATE dashboard_widgets SET position = $2 WHERE id = $1', [
          widgetId,
          position,
        ])
      await db.query('UPDATE dashboards SET updated_at = now() WHERE id = $1', [d.id])
      return { ok: true }
    },
  )

  app.post<{ Body: { kind: WidgetKind; query?: string; settings?: Settings } }>(
    '/core/dashboard-preview',
    { schema: { body: { ...widgetBody, required: ['kind'] } } },
    async (request, reply) => {
      const principal = await who(request, reply)
      if (!principal) return
      if (!(await canCreate(principal))) return reply.code(403).send({ error: 'forbidden' })
      const settings = request.body.settings ?? {}
      const allowed = new Set((await dimensionsFor(principal)).map((f) => f.value))
      const problem = settingsProblem(request.body.kind, settings, allowed)
      if (problem) return reply.code(400).send({ error: problem })
      return {
        data: await widgetData(principal, request.body.kind, request.body.query ?? '', settings),
      }
    },
  )

  app.post<{
    Params: { id: string }
    Body: { title: string; kind: WidgetKind; width?: number; query?: string; settings?: Settings }
  }>(
    '/core/dashboards/:id/widgets',
    { schema: { body: { ...widgetBody, required: ['title', 'kind'] } } },
    async (request, reply) => {
      const principal = await who(request, reply)
      if (!principal) return
      const d = await dashboard(request.params.id)
      if (!d || !canOpen(principal, d)) return reply.code(404).send({ error: 'not_found' })
      if (!canManage(principal, d)) return reply.code(403).send({ error: 'forbidden' })
      const name = request.body.title.trim()
      if (!name) return reply.code(400).send({ error: 'title_required' })
      const settings = request.body.settings ?? {}
      const allowed = new Set((await dimensionsFor(principal)).map((f) => f.value))
      const problem = settingsProblem(request.body.kind, settings, allowed)
      if (problem) return reply.code(400).send({ error: problem })
      const [count] = await db.query<{ n: number; last: number | null }>(
        'SELECT count(*)::int AS n, max(position) AS last FROM dashboard_widgets WHERE dashboard_id = $1',
        [d.id],
      )
      if ((count?.n ?? 0) >= DASH_LIMITS.widgets)
        return reply.code(409).send({ error: 'too_many_widgets' })
      const id = randomUUID()
      // The filter is stored in its tidy form: unknown or bad parts are dropped here, once.
      const query = itemFiltersToQuery({ ...parseItemFilters(request.body.query ?? ''), page: 1 })
      await db.query(
        `INSERT INTO dashboard_widgets (id, dashboard_id, position, width, title, kind, query, settings)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [
          id,
          d.id,
          (count?.last ?? -1) + 1,
          request.body.width ?? 1,
          name,
          request.body.kind,
          query,
          JSON.stringify(settings),
        ],
      )
      await db.query('UPDATE dashboards SET updated_at = now() WHERE id = $1', [d.id])
      return reply.code(201).send({ id })
    },
  )

  async function widgetFor(principal: UserPrincipal, id: string, reply: FastifyReply) {
    const [w] = await db.query<WidgetRow>(
      'SELECT id, dashboard_id, position, width, title, kind, query, settings FROM dashboard_widgets WHERE id = $1',
      [id],
    )
    const d = w ? await dashboard(w.dashboard_id) : undefined
    if (!w || !d || !canOpen(principal, d)) {
      void reply.code(404).send({ error: 'not_found' })
      return null
    }
    if (!canManage(principal, d)) {
      void reply.code(403).send({ error: 'forbidden' })
      return null
    }
    return w
  }

  app.patch<{
    Params: { id: string }
    Body: { title?: string; width?: number; query?: string; settings?: Settings; position?: number }
  }>(
    '/core/dashboard-widgets/:id',
    { schema: { body: { ...widgetBody, minProperties: 1 } } },
    async (request, reply) => {
      const principal = await who(request, reply)
      if (!principal) return
      const w = await widgetFor(principal, request.params.id, reply)
      if (!w) return
      const body = request.body
      const name = body.title?.trim()
      if (body.title !== undefined && !name)
        return reply.code(400).send({ error: 'title_required' })
      if (body.settings) {
        const allowed = new Set((await dimensionsFor(principal)).map((f) => f.value))
        const problem = settingsProblem(w.kind, body.settings, allowed)
        if (problem) return reply.code(400).send({ error: problem })
      }
      const query =
        body.query === undefined
          ? null
          : itemFiltersToQuery({ ...parseItemFilters(body.query), page: 1 })
      await db.query(
        `UPDATE dashboard_widgets SET title = COALESCE($2, title), width = COALESCE($3, width),
           query = COALESCE($4, query), settings = COALESCE($5::jsonb, settings),
           position = COALESCE($6, position) WHERE id = $1`,
        [
          w.id,
          name ?? null,
          body.width ?? null,
          query,
          body.settings ? JSON.stringify(body.settings) : null,
          body.position ?? null,
        ],
      )
      return { ok: true }
    },
  )

  app.delete<{ Params: { id: string } }>('/core/dashboard-widgets/:id', async (request, reply) => {
    const principal = await who(request, reply)
    if (!principal) return
    const w = await widgetFor(principal, request.params.id, reply)
    if (!w) return
    await db.query('DELETE FROM dashboard_widgets WHERE id = $1', [w.id])
    return { ok: true }
  })
}

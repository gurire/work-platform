/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped JSON replies */
// Dashboards people build (docs/dashboards-plan.md), against made-up items.
import { rmSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { createPgliteDb, type Db } from '../src/db/db.js'
import { migrate } from '../src/db/migrations.js'
import { memoryFileStore } from '../src/files.js'
import { folderBundle } from '../src/import/bundle.js'
import { runImport } from '../src/import/run.js'
import { writeFakeBundle, type FakeBundle } from './import/fake-bundle.js'

let db: Db
let app: FastifyInstance
let bundle: FakeBundle

async function call(
  user: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) {
  const res = await app.inject({
    method,
    url,
    headers: { 'x-dev-user': user },
    ...(payload ? { payload } : {}),
  })
  const parse = (): any => {
    try {
      return JSON.parse(res.body)
    } catch {
      return {}
    }
  }
  return { status: res.statusCode, body: parse() }
}
const user = (id: string, name: string, role: string) =>
  db.query('INSERT INTO users (id, name, org_role) VALUES ($1, $2, $3)', [id, name, role])

beforeAll(async () => {
  db = await createPgliteDb()
  await migrate(db)
  await user('boss', 'Bea Boss', 'org_admin')
  await user('lead', 'Lee Lead', 'member')
  await user('mem', 'Mo Member', 'member')
  await user('view', 'Vi Viewer', 'viewer')
  const files = memoryFileStore()
  bundle = writeFakeBundle()
  // Two made-up teams with eight items: FA (4) and FB2 (4).
  await runImport(db, folderBundle(bundle.dir), { mode: 'apply', batchId: 'dash', files })
  await db.query("INSERT INTO team_members (team_id, user_id, role) VALUES ('FA', 'lead', 'admin')")
  await db.query("INSERT INTO team_members (team_id, user_id, role) VALUES ('FA', 'mem', 'member')")
  // FB2 becomes private: only its members, and org admins, may see its items.
  await db.query("UPDATE teams SET is_private = true WHERE id = 'FB2'")
  app = buildApp({ db, devAuth: true, files })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
  rmSync(bundle.dir, { recursive: true, force: true })
})

describe('dashboards people build', () => {
  let id = ''

  it('lets leads create dashboards, and nobody else', async () => {
    expect((await call('mem', 'POST', '/core/dashboards', { name: 'Mine' })).status).toBe(403)
    expect((await call('view', 'POST', '/core/dashboards', { name: 'Mine' })).status).toBe(403)
    expect((await call('boss', 'POST', '/core/dashboards', { name: 'Org view' })).status).toBe(201)
    const made = await call('lead', 'POST', '/core/dashboards', { name: '  Team health  ' })
    expect(made.status).toBe(201)
    expect(made.body.name).toBe('Team health')
    id = made.body.id
    expect((await call('lead', 'GET', '/core/dashboards')).body.canCreate).toBe(true)
    expect((await call('mem', 'GET', '/core/dashboards')).body.canCreate).toBe(false)
  })

  it('counts by one field, and each slice opens exactly its items', async () => {
    const added = await call('lead', 'POST', `/core/dashboards/${id}/widgets`, {
      title: 'By stage',
      kind: 'breakdown',
      query: 'team=FA',
      settings: { by: 'status', chart: 'pie' },
    })
    expect(added.status).toBe(201)
    const { body } = await call('lead', 'GET', `/core/dashboards/${id}`)
    const widget = body.widgets[0]
    expect(widget.data.total).toBe(4)
    expect(widget.data.buckets.map((b: any) => [b.label, b.count])).toEqual([
      ['Testing', 2],
      ['Closed', 1],
      ['Parked', 1],
    ])
    for (const bucket of widget.data.buckets) {
      const list = await call('lead', 'GET', `/core/items?${bucket.query}`)
      expect(list.body.total).toBe(bucket.count)
    }
  })

  it('counts by two fields with totals', async () => {
    await call('lead', 'POST', `/core/dashboards/${id}/widgets`, {
      title: 'Stage by kind',
      kind: 'pivot',
      width: 2,
      query: 'team=FA',
      settings: { rows: 'status', cols: 'kind' },
    })
    const { body } = await call('lead', 'GET', `/core/dashboards/${id}`)
    const p = body.widgets[1].data
    expect(p.cols.map((c: any) => [c.label, c.total])).toEqual([
      ['Task', 2],
      ['Bug', 1],
      ['Epic', 1],
    ])
    expect(p.rows.map((r: any) => [r.label, r.cells.map((c: any) => c.count), r.total])).toEqual([
      ['Testing', [1, 0, 1], 2],
      ['Closed', [0, 1, 0], 1],
      ['Parked', [1, 0, 0], 1],
    ])
    const cell = p.rows[0].cells[2]
    expect(
      (await call('lead', 'GET', `/core/items?${cell.query}`)).body.items.map((i: any) => i.key),
    ).toEqual(['FA-1'])
    expect(p.rows[1].cells[0].query).toBeNull()
  })

  it('swaps the rows and columns of a pivot, for its owner only', async () => {
    const before = (await call('lead', 'GET', `/core/dashboards/${id}`)).body.widgets[1]
    const swapped = { rows: before.settings.cols, cols: before.settings.rows }
    expect(
      (await call('mem', 'PATCH', `/core/dashboard-widgets/${before.id}`, { settings: swapped }))
        .status,
    ).toBe(404) // private dashboard: it does not exist for anyone else
    expect(
      (await call('lead', 'PATCH', `/core/dashboard-widgets/${before.id}`, { settings: swapped }))
        .status,
    ).toBe(200)
    const after = (await call('lead', 'GET', `/core/dashboards/${id}`)).body.widgets[1].data
    expect(after.rows.map((r: any) => [r.label, r.total])).toEqual([
      ['Task', 2],
      ['Bug', 1],
      ['Epic', 1],
    ])
    expect(after.cols.map((c: any) => c.label)).toEqual(['Testing', 'Closed', 'Parked'])
    expect(after.total).toBe(4)
    // Back again, so the tests below see it as it was.
    await call('lead', 'PATCH', `/core/dashboard-widgets/${before.id}`, {
      settings: before.settings,
    })
  })

  it('offers a team’s own pick fields to count by, and refuses anything else', async () => {
    const fields = (await call('boss', 'GET', '/core/dashboard-fields')).body.fields
    expect(fields.map((f: any) => f.value)).toEqual(
      expect.arrayContaining(['status', 'owner', 'kind', 'cf.severity', 'cf.sector']),
    )
    // Text and number fields cannot be counted by.
    expect(fields.map((f: any) => f.value)).not.toContain('cf.catalogue_id')
    const bad = await call('lead', 'POST', `/core/dashboards/${id}/widgets`, {
      title: 'Bad',
      kind: 'breakdown',
      settings: { by: 'cf.catalogue_id' },
    })
    expect(bad.status).toBe(400)
    const same = await call('lead', 'POST', '/core/dashboard-preview', {
      kind: 'pivot',
      settings: { rows: 'status', cols: 'status' },
    })
    expect(same.body.error).toBe('choose_two_different_fields')
  })

  it('keeps a private dashboard to its creator until it is shared', async () => {
    expect((await call('mem', 'GET', `/core/dashboards/${id}`)).status).toBe(404)
    expect((await call('mem', 'GET', '/core/dashboards')).body.dashboards).toEqual([])
    expect((await call('lead', 'PATCH', `/core/dashboards/${id}`, { shared: true })).status).toBe(
      200,
    )
    const seen = await call('mem', 'GET', `/core/dashboards/${id}`)
    expect(seen.status).toBe(200)
    expect(seen.body.canEdit).toBe(false)
    expect((await call('view', 'GET', `/core/dashboards/${id}`)).status).toBe(200)
  })

  it('lets only the creator and org admins change a shared dashboard', async () => {
    expect(
      (await call('mem', 'PATCH', `/core/dashboards/${id}`, { name: 'Hijacked' })).status,
    ).toBe(403)
    expect((await call('mem', 'DELETE', `/core/dashboards/${id}`)).status).toBe(403)
    const widgets = (await call('lead', 'GET', `/core/dashboards/${id}`)).body.widgets
    expect((await call('mem', 'DELETE', `/core/dashboard-widgets/${widgets[0].id}`)).status).toBe(
      403,
    )
    expect(
      (await call('boss', 'PATCH', `/core/dashboards/${id}`, { name: 'Team health 2' })).status,
    ).toBe(200)
  })

  it('counts only the items each reader may see', async () => {
    const made = await call('boss', 'POST', '/core/dashboards', {
      name: 'Everything',
      shared: true,
    })
    await call('boss', 'POST', `/core/dashboards/${made.body.id}/widgets`, {
      title: 'All items',
      kind: 'number',
    })
    await call('boss', 'POST', `/core/dashboards/${made.body.id}/widgets`, {
      title: 'By team',
      kind: 'breakdown',
      settings: { by: 'team' },
    })
    const forBoss = (await call('boss', 'GET', `/core/dashboards/${made.body.id}`)).body.widgets
    expect(forBoss[0].data.total).toBe(8)
    expect(forBoss[1].data.buckets.map((b: any) => b.label).sort()).toEqual([
      'Fake Alpha',
      'Fake Beta 2',
    ])
    // Mo is not in the private team: its four items, and its name, are simply not there.
    const forMo = (await call('mem', 'GET', `/core/dashboards/${made.body.id}`)).body.widgets
    expect(forMo[0].data.total).toBe(4)
    expect(forMo[1].data.buckets.map((b: any) => b.label)).toEqual(['Fake Alpha'])
    expect(JSON.stringify(forMo)).not.toContain('Fake Beta 2')
  })

  it('shows nothing for a widget built on a field the reader cannot see', async () => {
    const made = await call('boss', 'POST', '/core/dashboards', { name: 'Sectors', shared: true })
    await call('boss', 'POST', `/core/dashboards/${made.body.id}/widgets`, {
      title: 'By sector',
      kind: 'breakdown',
      settings: { by: 'cf.sector' },
    })
    const forBoss = (await call('boss', 'GET', `/core/dashboards/${made.body.id}`)).body.widgets[0]
    expect(forBoss.data.buckets.length).toBeGreaterThan(0)
    // "Sector" belongs to the private team; someone outside it is told nothing about it.
    const forMo = (await call('mem', 'GET', `/core/dashboards/${made.body.id}`)).body.widgets[0]
    expect(forMo.data).toBeUndefined()
    expect(forMo.unavailable).toBe('choose_a_field')
  })

  it('removes a dashboard with its widgets', async () => {
    expect((await call('lead', 'DELETE', `/core/dashboards/${id}`)).status).toBe(200)
    expect((await call('lead', 'GET', `/core/dashboards/${id}`)).status).toBe(404)
    const [left] = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM dashboard_widgets WHERE dashboard_id = $1',
      [id],
    )
    expect(left!.n).toBe(0)
  })
})

describe('dashboards over time', () => {
  let id = ''
  const widgets = async (who: string) =>
    (await call(who, 'GET', `/core/dashboards/${id}`)).body.widgets
  /** Every point with a count opens exactly that many items in the Items list. */
  const pointsOpenTheirItems = async (who: string, series: any[]) => {
    let checked = 0
    for (const line of series) {
      expect(line.total).toBe(line.counts.reduce((sum: number, c: number) => sum + c, 0))
      for (const [i, count] of line.counts.entries()) {
        if (!count) continue
        const list = await call(who, 'GET', `/core/items?${line.queries[i]}`)
        expect(list.body.total).toBe(count)
        checked++
      }
    }
    return checked
  }

  beforeAll(async () => {
    // Two of the made-up items were created just now, whatever dates the bundle gave them.
    await db.query(
      "UPDATE work_items SET created_at = now() WHERE id IN (SELECT id FROM work_items WHERE team_id = 'FA' ORDER BY id LIMIT 2)",
    )
    const made = await call('boss', 'POST', '/core/dashboards', { name: 'Flow', shared: true })
    id = made.body.id
  })

  it('counts created and finished items for each month', async () => {
    const added = await call('boss', 'POST', `/core/dashboards/${id}/widgets`, {
      title: 'Created vs finished',
      kind: 'created_done',
      settings: { period: 'month', span: 120 },
    })
    expect(added.status).toBe(201)
    const [widget] = await widgets('boss')
    expect(widget.data.period).toBe('month')
    expect(widget.data.periods).toHaveLength(120)
    expect(widget.data.series.map((s: any) => s.label)).toEqual(['Created', 'Finished'])
    const [created] = widget.data.series
    expect(created.counts).toHaveLength(120)
    // The two items created just now land in the last month shown.
    expect(created.counts.at(-1)).toBeGreaterThanOrEqual(2)
    expect(await pointsOpenTheirItems('boss', widget.data.series)).toBeGreaterThan(0)
  })

  it('draws one line for each value of a field, by week', async () => {
    const added = await call('boss', 'POST', `/core/dashboards/${id}/widgets`, {
      title: 'Created by team',
      kind: 'trend',
      settings: { period: 'week', span: 12, date: 'created', by: 'team' },
    })
    expect(added.status).toBe(201)
    const widget = (await widgets('boss'))[1]
    expect(widget.data.periods).toHaveLength(12)
    const alpha = widget.data.series.find((s: any) => s.label === 'Fake Alpha')
    expect(alpha.counts.at(-1)).toBeGreaterThanOrEqual(2)
    expect(await pointsOpenTheirItems('boss', widget.data.series)).toBeGreaterThan(0)
    // Someone outside the private team sees neither its line nor its name.
    const forMo = (await widgets('mem'))[1]
    expect(JSON.stringify(forMo)).not.toContain('Fake Beta 2')
    await pointsOpenTheirItems('mem', forMo.data.series)
  })

  it('refuses a time span or a field it does not know', async () => {
    const bad = (settings: object) =>
      call('boss', 'POST', `/core/dashboards/${id}/widgets`, {
        title: 'x',
        kind: 'trend',
        settings,
      })
    expect((await bad({ period: 'day' })).status).toBe(400)
    expect((await bad({ period: 'week', span: 5000 })).status).toBe(400)
    expect((await bad({ period: 'week', by: 'nonsense' })).status).toBe(400)
  })
})

describe('arranging and copying dashboards', () => {
  let id = ''
  const titles = async (who: string, board = id) =>
    (await call(who, 'GET', `/core/dashboards/${board}`)).body.widgets.map((w: any) => w.title)
  const widgetIds = async () =>
    (await call('boss', 'GET', `/core/dashboards/${id}`)).body.widgets.map((w: any) => w.id)

  beforeAll(async () => {
    const made = await call('boss', 'POST', '/core/dashboards', { name: 'Arrange', shared: true })
    id = made.body.id
    for (const title of ['One', 'Two', 'Three'])
      await call('boss', 'POST', `/core/dashboards/${id}/widgets`, { title, kind: 'number' })
  })

  it('saves a new order, for those who may change the dashboard', async () => {
    const [one, two, three] = await widgetIds()
    const put = (who: string, ids: string[]) =>
      call(who, 'PUT', `/core/dashboards/${id}/order`, { ids })
    expect((await put('lead', [three, one, two])).status).toBe(403)
    expect((await put('boss', [three, one, two])).status).toBe(200)
    expect(await titles('boss')).toEqual(['Three', 'One', 'Two'])
    // The order must name every widget of this dashboard exactly once.
    expect((await put('boss', [one, two])).status).toBe(400)
    expect((await put('boss', [one, one, two])).status).toBe(400)
    expect((await put('boss', [one, two, 'someone-elses'])).status).toBe(400)
    expect(await titles('boss')).toEqual(['Three', 'One', 'Two'])
  })

  it('gives a lead a private copy to change, and nobody else', async () => {
    expect((await call('mem', 'POST', `/core/dashboards/${id}/copy`)).status).toBe(403)
    const copy = await call('lead', 'POST', `/core/dashboards/${id}/copy`)
    expect(copy.status).toBe(201)
    expect(copy.body.name).toBe('Copy of Arrange')
    const mine = (await call('lead', 'GET', `/core/dashboards/${copy.body.id}`)).body
    expect(mine).toMatchObject({ shared: false, mine: true, canEdit: true })
    expect(await titles('lead', copy.body.id)).toEqual(['Three', 'One', 'Two'])
    // The copy is private, and the original is untouched.
    expect((await call('boss', 'GET', `/core/dashboards/${copy.body.id}`)).status).toBe(404)
    expect(await titles('boss')).toEqual(['Three', 'One', 'Two'])
  })

  it('does not copy a dashboard the person cannot open', async () => {
    const hidden = await call('boss', 'POST', '/core/dashboards', { name: 'Private' })
    expect((await call('lead', 'POST', `/core/dashboards/${hidden.body.id}/copy`)).status).toBe(404)
  })
})

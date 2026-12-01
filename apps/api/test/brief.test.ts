/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped JSON replies */
// Weekly briefing and capacity check (specs/briefing.md, DRAFT).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { createPgliteDb, type Db } from '../src/db/db.js'
import { migrate } from '../src/db/migrations.js'
import { memoryFileStore } from '../src/files.js'

let db: Db
let app: FastifyInstance

beforeAll(async () => {
  db = await createPgliteDb()
  await migrate(db)
  await db.exec(`
    INSERT INTO users (id, name, org_role) VALUES ('ana', 'Ana', 'member'), ('ben', 'Ben', 'member'), ('out', 'Out', 'member');
    INSERT INTO teams (id, key, name, is_private, weekly_capacity) VALUES ('DATA', 'DATA', 'Data', false, 10), ('SEC', 'SEC', 'Secret', true, 10);
    INSERT INTO team_members (team_id, user_id, role) VALUES ('DATA', 'ana', 'admin'), ('DATA', 'ben', 'member'), ('SEC', 'ben', 'member');
    INSERT INTO projects (id, name, colour, owner_id) VALUES ('p1', 'Project one', 1, 'ana');
  `)
  app = buildApp({ db, devAuth: true, files: memoryFileStore() })
  await app.ready()
})

afterAll(async () => {
  await app.close()
})

async function call(
  user: string,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  payload?: unknown,
) {
  const res = await app.inject({
    method,
    url,
    headers: { 'x-dev-user': user },
    ...(payload ? { payload: payload as object } : {}),
  })
  return { status: res.statusCode, body: res.json() as Record<string, any> }
}

const newItem = async (user: string, teamId: string, title: string, extra: object = {}) =>
  (await call(user, 'POST', '/core/items', { teamId, title, ...extra })).body['item'] as Record<
    string,
    any
  >

/** Backlog to In progress, one allowed step at a time. */
const start = async (id: string) => {
  for (const statusId of ['todo', 'in_progress']) {
    const res = await call('ana', 'PATCH', `/items/${id}`, { statusId })
    if (res.status !== 200)
      throw new Error(`move to ${statusId} failed: ${JSON.stringify(res.body)}`)
  }
}

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

describe('weekly briefing', () => {
  it('reports what finished, moved, is late and needs attention for a project', async () => {
    const done = await newItem('ana', 'DATA', 'Finished thing', { projectId: 'p1' })
    await call('ana', 'PATCH', `/items/${done['id']}`, { statusId: 'done' })
    const moved = await newItem('ana', 'DATA', 'Started thing', { projectId: 'p1' })
    await start(moved['id'])
    const late = await newItem('ana', 'DATA', 'Late thing', { projectId: 'p1' })
    await call('ana', 'PATCH', `/core/items/${late['id']}/plan`, { dueOn: inDays(-3) })
    const stale = await newItem('ana', 'DATA', 'Stale thing', { projectId: 'p1' })
    await start(stale['id'])
    await db.query(
      "UPDATE stage_history SET entered_at = now() - interval '10 days' WHERE item_id = $1 AND left_at IS NULL",
      [stale['id']],
    )
    await db.query('UPDATE work_items SET confirmed_at = NULL WHERE id = $1', [stale['id']])
    await call('ana', 'POST', `/core/items/${moved['id']}/decisions`, {
      title: 'Ship it in two parts',
    })
    await newItem('ana', 'DATA', 'Not in the project')

    const res = await call('out', 'GET', '/core/briefing?projectId=p1')
    expect(res.status).toBe(200)
    expect(res.body['scope']).toEqual({ kind: 'project', id: 'p1', name: 'Project one' })
    expect(res.body['status']).toBe('at_risk')
    expect(res.body['counts']).toMatchObject({
      open: 3,
      finished: 1,
      moved: 1,
      added: 4,
      overdue: 1,
      stale: 1,
      waiting: 0,
    })
    expect(res.body['finished'].map((i: any) => i.title)).toEqual(['Finished thing'])
    expect(res.body['overdue'].map((i: any) => i.title)).toEqual(['Late thing'])
    expect(res.body['stale'].map((i: any) => i.title)).toEqual(['Stale thing'])
    expect(res.body['decisions'].map((d: any) => d.title)).toEqual(['Ship it in two parts'])
    expect(res.body['progress']).toMatchObject({ done: 1, total: 4, percent: 25 })
  })

  it('briefs a team, and hides a private team from outsiders', async () => {
    const team = await call('ben', 'GET', '/core/briefing?teamId=DATA')
    expect(team.status).toBe(200)
    expect(team.body['counts'].added).toBe(5)
    await newItem('ben', 'SEC', 'Secret thing', { projectId: 'p1' })
    expect((await call('ana', 'GET', '/core/briefing?teamId=SEC')).status).toBe(404)
    expect((await call('ben', 'GET', '/core/briefing?teamId=SEC')).body['counts'].open).toBe(1)
    // The project briefing leaves the private team's item out for people who cannot see it.
    expect((await call('ana', 'GET', '/core/briefing?projectId=p1')).body['counts'].added).toBe(4)
    expect((await call('ben', 'GET', '/core/briefing?projectId=p1')).body['counts'].added).toBe(5)
  })

  it('needs exactly one scope', async () => {
    expect((await call('ana', 'GET', '/core/briefing')).status).toBe(400)
    expect((await call('ana', 'GET', '/core/briefing?projectId=p1&teamId=DATA')).status).toBe(400)
    expect((await call('ana', 'GET', '/core/briefing?projectId=nope')).status).toBe(404)
  })
})

describe('capacity check', () => {
  it('adds up the owner’s open work due in the same week and says how far over it is', async () => {
    const due = inDays(21)
    const a = await newItem('ana', 'DATA', 'Big job')
    await call('ana', 'PATCH', `/items/${a['id']}`, { assigneeId: 'ben' })
    await call('ana', 'PATCH', `/core/items/${a['id']}/plan`, { dueOn: due, estimate: 8 })
    const first = await call('ana', 'GET', `/core/items/${a['id']}/capacity`)
    expect(first.body['capacity']).toMatchObject({
      ownerId: 'ben',
      load: 8,
      capacity: 10,
      over: 0,
      items: 1,
      unit: 'hours',
    })

    const b = await newItem('ana', 'DATA', 'Second job')
    await call('ana', 'PATCH', `/items/${b['id']}`, { assigneeId: 'ben' })
    await call('ana', 'PATCH', `/core/items/${b['id']}/plan`, { dueOn: due, estimate: 5 })
    const second = await call('ana', 'GET', `/core/items/${b['id']}/capacity`)
    expect(second.body['capacity']).toMatchObject({ load: 13, over: 3, items: 2 })
    expect(second.body['capacity'].weekStart <= due).toBe(true)

    // Finished work no longer counts.
    await call('ana', 'PATCH', `/items/${a['id']}`, { statusId: 'done' })
    const after = await call('ana', 'GET', `/core/items/${b['id']}/capacity`)
    expect(after.body['capacity']).toMatchObject({ load: 5, over: 0 })
  })

  it('says nothing without an owner or a due date, and hides private items', async () => {
    const bare = await newItem('ana', 'DATA', 'No date')
    expect(
      (await call('ana', 'GET', `/core/items/${bare['id']}/capacity`)).body['capacity'],
    ).toBeNull()
    const secret = await newItem('ben', 'SEC', 'Secret job')
    expect((await call('ana', 'GET', `/core/items/${secret['id']}/capacity`)).status).toBe(404)
  })
})

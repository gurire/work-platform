/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped JSON replies */
// Item events and the Activity list (specs/data-model.md rule 30).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { createPgliteDb, type Db } from '../src/db/db.js'
import { migrate } from '../src/db/migrations.js'
import { memoryFileStore } from '../src/files.js'

let db: Db
let app: FastifyInstance
let id = ''

async function call(
  user: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  url: string,
  payload?: object,
) {
  const res = await app.inject({
    method,
    url,
    headers: { 'x-dev-user': user },
    ...(payload ? { payload } : {}),
  })
  return { status: res.statusCode, body: res.json() as Record<string, any> }
}

beforeAll(async () => {
  db = await createPgliteDb()
  await migrate(db)
  await db.exec(`
    INSERT INTO users (id, name, org_role) VALUES ('ana', 'Ana', 'member'), ('ben', 'Ben', 'member'), ('out', 'Out', 'member');
    INSERT INTO teams (id, key, name, is_private) VALUES ('DATA', 'DATA', 'Data', false), ('SEC', 'SEC', 'Secret', true);
    INSERT INTO team_members (team_id, user_id, role) VALUES ('DATA', 'ana', 'admin'), ('DATA', 'ben', 'member'), ('SEC', 'ben', 'admin');
    INSERT INTO projects (id, name, colour, owner_id) VALUES ('p1', 'Project one', 1, 'ana');
    INSERT INTO field_defs (id, team_id, key, label, type, options, position) VALUES ('f1', 'DATA', 'source_url', 'Source link', 'link', '[]', 1);
  `)
  app = buildApp({ db, devAuth: true, files: memoryFileStore() })
  await app.ready()
  id = (await call('ana', 'POST', '/core/items', { teamId: 'DATA', title: 'Rainfall refresh' }))
    .body['item'].id
})

afterAll(async () => {
  await app.close()
})

const activity = async (user = 'ana') =>
  (await call(user, 'GET', `/core/items/${id}/activity`)).body
const changed = (body: Record<string, any>, field: string) =>
  (body['entries'] as any[]).filter((e) => e.kind === 'changed' && e.field === field)

describe('item activity', () => {
  it('starts with the item being created', async () => {
    const body = await activity()
    expect(body['entries']).toHaveLength(1)
    expect(body['entries'][0]).toMatchObject({ kind: 'created', actorId: 'ana' })
  })

  it('records each changed field with its value before and after', async () => {
    await call('ana', 'PATCH', `/items/${id}`, {
      title: 'Rainfall refresh 2026',
      assigneeId: 'ben',
      priority: 3,
    })
    await call('ana', 'PATCH', `/core/items/${id}/plan`, {
      dueOn: '2026-12-20',
      labels: ['monthly'],
      projectId: 'p1',
    })
    await call('ana', 'PATCH', `/core/items/${id}/plan`, { dueOn: '2026-12-24' })
    await call('ben', 'PATCH', `/core/items/${id}/commitment`, {
      nextStep: 'Pull the December file',
    })
    await call('ana', 'PUT', `/core/items/${id}/description`, { description: 'x'.repeat(900) })
    await call('ana', 'PATCH', `/core/items/${id}/fields`, {
      values: { source_url: 'https://example.org/data' },
    })
    const body = await activity()
    expect(changed(body, 'title')[0]).toMatchObject({
      before: 'Rainfall refresh',
      after: 'Rainfall refresh 2026',
      actorId: 'ana',
    })
    expect(changed(body, 'owner')[0]).toMatchObject({ before: null, after: 'ben' })
    expect(changed(body, 'priority')[0]).toMatchObject({ before: 0, after: 3 })
    // Newest first: the second due date change is listed before the first.
    expect(changed(body, 'due').map((e) => [e.before, e.after])).toEqual([
      ['2026-12-20', '2026-12-24'],
      [null, '2026-12-20'],
    ])
    expect(changed(body, 'labels')[0].after).toEqual(['monthly'])
    expect(changed(body, 'project')[0].after).toBe('p1')
    expect(changed(body, 'next_step')[0]).toMatchObject({
      actorId: 'ben',
      after: 'Pull the December file',
    })
    // Long text is cut in the log.
    expect(changed(body, 'description')[0].after.length).toBeLessThan(310)
    expect(changed(body, 'field:source_url')[0]).toMatchObject({
      label: 'Source link',
      type: 'link',
      after: 'https://example.org/data',
    })
  })

  it('writes nothing when a save changes nothing', async () => {
    const before = (await activity())['total']
    await call('ana', 'PATCH', `/core/items/${id}/plan`, { dueOn: '2026-12-24' })
    await call('ana', 'PATCH', `/items/${id}`, { title: 'Rainfall refresh 2026' })
    expect((await activity())['total']).toBe(before)
  })

  it('lists stage moves with the stage names', async () => {
    await call('ana', 'PATCH', `/items/${id}`, { statusId: 'todo' })
    const move = ((await activity())['entries'] as any[]).find((e) => e.kind === 'moved')
    expect(move).toMatchObject({ before: 'Backlog', actorId: 'ana' })
    expect(String(move.after)).toMatch(/^to ?do$/i)
  })

  it('is hidden with the item', async () => {
    const secret = (await call('ben', 'POST', '/core/items', { teamId: 'SEC', title: 'S' })).body[
      'item'
    ]
    expect((await call('ana', 'GET', `/core/items/${secret.id}/activity`)).status).toBe(404)
    expect((await call('out', 'GET', `/core/items/${id}/activity`)).status).toBe(200)
  })
})

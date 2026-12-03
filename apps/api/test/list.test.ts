/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped JSON replies */
// The Items list (specs/items-list.md, DRAFT).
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
    INSERT INTO teams (id, key, name, is_private) VALUES ('DATA', 'DATA', 'Data', false), ('WEB', 'WEB', 'Web', false), ('SEC', 'SEC', 'Secret', true);
    INSERT INTO team_members (team_id, user_id, role) VALUES ('DATA', 'ana', 'admin'), ('WEB', 'ana', 'member'), ('DATA', 'ben', 'member'), ('SEC', 'ben', 'member');
    INSERT INTO projects (id, name, colour, owner_id) VALUES ('p1', 'Project one', 1, 'ana');
  `)
  app = buildApp({ db, devAuth: true, files: memoryFileStore() })
  await app.ready()
  const mk = async (user: string, teamId: string, title: string, extra: object = {}) =>
    (
      (
        await app.inject({
          method: 'POST',
          url: '/core/items',
          headers: { 'x-dev-user': user },
          payload: { teamId, title, ...extra },
        })
      ).json() as any
    ).item
  const patch = (user: string, url: string, payload: object) =>
    app.inject({ method: 'PATCH', url, headers: { 'x-dev-user': user }, payload })
  const a = await mk('ana', 'DATA', 'Rainfall refresh', { projectId: 'p1' })
  await patch('ana', `/items/${a.id}`, { assigneeId: 'ben' })
  await patch('ana', `/core/items/${a.id}/plan`, { labels: ['monthly'], dueOn: '2020-01-01' })
  const b = await mk('ana', 'DATA', '100% coverage check')
  await patch('ana', `/items/${b.id}`, { statusId: 'done' })
  await mk('ana', 'WEB', 'Portal home page', { projectId: 'p1' })
  await mk('ben', 'SEC', 'Secret rainfall keys')
  for (let i = 0; i < 52; i++) await mk('ana', 'WEB', `Bulk ${i}`)
})

afterAll(async () => {
  await app.close()
})

async function list(user: string, query = '') {
  const res = await app.inject({
    method: 'GET',
    url: `/core/items${query ? `?${query}` : ''}`,
    headers: { 'x-dev-user': user },
  })
  return { status: res.statusCode, body: res.json() as Record<string, any> }
}

describe('items list', () => {
  it('pages the list and never shows a private team to outsiders', async () => {
    const all = await list('ana')
    expect(all.status).toBe(200)
    expect(all.body['total']).toBe(55)
    expect(all.body['items']).toHaveLength(50)
    expect(all.body['pages']).toBe(2)
    expect((await list('ana', 'page=2')).body['items']).toHaveLength(5)
    // A page past the end gives the last page, not an empty one.
    expect((await list('ana', 'page=9')).body['page']).toBe(2)
    expect((await list('ben')).body['total']).toBe(56)
    expect((await list('ana', 'q=rainfall')).body['items'].map((i: any) => i.title)).toEqual([
      'Rainfall refresh',
    ])
    expect((await list('ben', 'q=rainfall')).body['total']).toBe(2)
  })

  it('filters, and counts the strip and the options with the other filters applied', async () => {
    const res = await list('ana', 'team=DATA&sort=key&dir=asc')
    expect(res.body['items'].map((i: any) => i.title)).toEqual([
      'Rainfall refresh',
      '100% coverage check',
    ])
    expect(res.body['strip']).toEqual({ waiting: 1, doing: 0, review: 0, done: 1 })
    expect(res.body['facets'].team).toEqual({ DATA: 2, WEB: 53 })
    expect(res.body['facets'].owner).toEqual({ ben: 1, none: 1 })

    expect((await list('ana', 'project=p1')).body['total']).toBe(2)
    expect((await list('ana', 'label=monthly')).body['total']).toBe(1)
    expect((await list('ana', 'due=overdue')).body['total']).toBe(1)
    expect((await list('ana', 'stage=done')).body['items'][0].title).toBe('100% coverage check')
    expect((await list('ana', 'owner=ben&team=WEB')).body['total']).toBe(0)
  })

  it('treats % and _ in a search as plain characters', async () => {
    expect((await list('ana', `q=${encodeURIComponent('100%')}`)).body['total']).toBe(1)
    expect((await list('ana', `q=${encodeURIComponent('%')}`)).body['total']).toBe(1)
    expect((await list('ana', `q=${encodeURIComponent('_')}`)).body['total']).toBe(0)
  })

  it('finds pasted keys and names the ones it cannot', async () => {
    const res = await list('ana', 'ids=DATA-1,web-1,SEC-1,NOPE-7&sort=key&dir=asc')
    expect(res.body['items'].map((i: any) => i.key)).toEqual(['DATA-1', 'WEB-1'])
    // SEC-1 exists but is private, so for Ana it is simply not found.
    expect(res.body['missingIds']).toEqual(['SEC-1', 'NOPE-7'])
  })

  it('needs a signed-in person', async () => {
    const res = await app.inject({ method: 'GET', url: '/core/items' })
    expect(res.statusCode).toBe(401)
  })
})

/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped JSON replies */
// Typed links, saved views, bulk changes and "export this view" (specs/items-list.md, DRAFT).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { createPgliteDb, type Db } from '../src/db/db.js'
import { migrate } from '../src/db/migrations.js'
import { memoryFileStore } from '../src/files.js'

let db: Db
let app: FastifyInstance
const ids: Record<string, string> = {}

async function call(
  user: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) {
  const res = await app.inject({
    method,
    url,
    headers: { 'x-dev-user': user },
    ...(payload ? { payload } : {}),
  })
  const text = res.body
  let body: Record<string, any> = {}
  try {
    body = JSON.parse(text)
  } catch {
    // CSV replies are read from `text`.
  }
  return { status: res.statusCode, body, text, headers: res.headers }
}

beforeAll(async () => {
  db = await createPgliteDb()
  await migrate(db)
  await db.exec(`
    INSERT INTO users (id, name, org_role) VALUES ('ana', 'Ana', 'member'), ('ben', 'Ben', 'member'), ('out', 'Out', 'member');
    INSERT INTO teams (id, key, name, is_private) VALUES ('DATA', 'DATA', 'Data', false), ('WEB', 'WEB', 'Web', false), ('SEC', 'SEC', 'Secret', true);
    INSERT INTO team_members (team_id, user_id, role) VALUES ('DATA', 'ana', 'admin'), ('WEB', 'ben', 'admin'), ('SEC', 'ben', 'admin');
    INSERT INTO field_defs (id, team_id, key, label, type, options, position) VALUES ('f1', 'DATA', 'source', 'Source', 'short_text', '[]', 1);
  `)
  app = buildApp({ db, devAuth: true, files: memoryFileStore() })
  await app.ready()
  for (const [ref, user, team, title] of [
    ['a', 'ana', 'DATA', 'Rainfall refresh'],
    ['b', 'ana', 'DATA', 'Rainfall, 2025 backfill'],
    ['w', 'ben', 'WEB', 'Rainfall page'],
    ['s', 'ben', 'SEC', 'Secret thing'],
  ] as const) {
    ids[ref] = (await call(user, 'POST', '/core/items', { teamId: team, title })).body['item'].id
  }
})

afterAll(async () => {
  await app.close()
})

describe('typed links', () => {
  it('reads the same link from both ends', async () => {
    const made = await call('ana', 'POST', `/core/items/${ids['a']}/links`, {
      kind: 'split_into',
      to: 'data-2',
    })
    expect(made.status).toBe(201)
    const from = (await call('ana', 'GET', `/core/items/${ids['a']}/links`)).body
    expect(from['links'][0]).toMatchObject({
      label: 'Split into',
      direction: 'out',
      item: { key: 'DATA-2' },
    })
    const to = (await call('ana', 'GET', `/core/items/${ids['b']}/links`)).body
    expect(to['links'][0]).toMatchObject({
      label: 'Split from',
      direction: 'in',
      item: { key: 'DATA-1' },
    })
  })

  it('refuses duplicates, self links and items the reader cannot see', async () => {
    const link = (kind: string, to: string) =>
      call('ana', 'POST', `/core/items/${ids['a']}/links`, { kind, to })
    expect((await link('split_into', 'DATA-2')).body['error']).toBe('link_exists')
    expect((await link('relates_to', 'DATA-1')).body['error']).toBe('link_to_self')
    expect((await link('relates_to', 'SEC-1')).body['error']).toBe('unknown_item')
    expect((await link('relates_to', 'WEB-1')).status).toBe(201)
    // "Relates to" is the same both ways, so the reverse is a duplicate.
    const back = await call('ben', 'POST', `/core/items/${ids['w']}/links`, {
      kind: 'relates_to',
      to: 'DATA-1',
    })
    expect(back.body['error']).toBe('link_exists')
  })

  it('counts links to hidden items without describing them', async () => {
    await call('ben', 'POST', `/core/items/${ids['s']}/links`, {
      kind: 'duplicate_of',
      to: 'WEB-1',
    })
    const seen = (await call('ana', 'GET', `/core/items/${ids['w']}/links`)).body
    expect(seen['links'].map((l: any) => l.item.key)).toEqual(['DATA-1'])
    expect(seen['hidden']).toBe(1)
    expect(seen['canEdit']).toBe(false)
  })

  it('lets someone who can edit either end remove a link', async () => {
    const [link] = (await call('ben', 'GET', `/core/items/${ids['w']}/links`)).body['links'].filter(
      (l: any) => l.item.key === 'DATA-1',
    )
    expect((await call('out', 'DELETE', `/core/links/${link.id}`)).status).toBe(403)
    expect((await call('ben', 'DELETE', `/core/links/${link.id}`)).status).toBe(200)
  })
})

describe('saved views', () => {
  it('keeps a view in its canonical form and shares it only when asked', async () => {
    const mine = await call('ana', 'POST', '/core/saved-views', {
      name: ' My data ',
      query: 'page=3&team=DATA&bogus=1',
    })
    expect(mine.body).toMatchObject({ name: 'My data', query: 'team=DATA', shared: false })
    await call('ana', 'POST', '/core/saved-views', {
      name: 'Overdue',
      query: 'due=overdue',
      shared: true,
    })
    expect(
      (await call('ana', 'GET', '/core/saved-views')).body['views'].map((v: any) => v.name),
    ).toEqual(['My data', 'Overdue'])
    const bens = (await call('ben', 'GET', '/core/saved-views')).body['views']
    expect(bens.map((v: any) => [v.name, v.mine])).toEqual([['Overdue', false]])
    expect((await call('ben', 'DELETE', `/core/saved-views/${bens[0].id}`)).status).toBe(403)
    expect((await call('ben', 'DELETE', `/core/saved-views/${mine.body['id']}`)).status).toBe(404)
    expect((await call('ana', 'DELETE', `/core/saved-views/${mine.body['id']}`)).status).toBe(200)
  })
})

describe('bulk changes', () => {
  it('changes what the person may change, skips the rest and records events', async () => {
    const res = await call('ana', 'POST', '/core/items/bulk', {
      ids: [ids['a'], ids['b'], ids['w'], ids['s'], 'nope'],
      set: { priority: 3, addLabels: ['Monthly'], dueOn: '2026-12-31' },
    })
    expect(res.body['changed']).toBe(2)
    expect(res.body['skipped'].map((s: any) => [s.key, s.reason])).toEqual([
      ['WEB-1', 'forbidden'],
      [null, 'not_found'],
      [null, 'not_found'],
    ])
    const item = (await call('ana', 'GET', `/core/items?ids=DATA-1`)).body['items'][0]
    expect(item).toMatchObject({ priority: 'high', labels: ['monthly'], dueOn: '2026-12-31' })
    const activity = (await call('ana', 'GET', `/core/items/${ids['a']}/activity`)).body['entries']
    expect(
      activity
        .filter((e: any) => e.kind === 'changed')
        .map((e: any) => e.field)
        .sort(),
    ).toEqual(['due', 'labels', 'priority'])
    // Asking for the same again changes nothing.
    const again = await call('ana', 'POST', '/core/items/bulk', {
      ids: [ids['a']],
      set: { priority: 3 },
    })
    expect(again.body).toMatchObject({ changed: 0, unchanged: 1 })
  })

  it('assigns owners and removes labels', async () => {
    const res = await call('ana', 'POST', '/core/items/bulk', {
      ids: [ids['a'], ids['b']],
      set: { assigneeId: 'ben', removeLabels: ['monthly'] },
    })
    expect(res.body['changed']).toBe(2)
    const item = (await call('ana', 'GET', `/core/items?ids=DATA-2`)).body['items'][0]
    expect(item).toMatchObject({ assigneeId: 'ben', labels: [] })
    const bad = await call('ana', 'POST', '/core/items/bulk', {
      ids: [ids['a']],
      set: { assigneeId: 'nobody' },
    })
    expect(bad.body['error']).toBe('unknown_assignee')
  })
})

describe('export this view', () => {
  it('gives the matching items as CSV, with the field columns on screen', async () => {
    await call('ana', 'PATCH', `/core/items/${ids['a']}/fields`, { values: { source: '=IMD' } })
    const res = await call(
      'ana',
      'GET',
      '/core/items-export?team=DATA&sort=key&dir=asc&cols=team,cf.source',
    )
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('text/csv')
    const lines = res.text.replace(/^\uFEFF/, '').split('\r\n')
    expect(lines[0]).toBe(
      'Key,Title,Team,Stage,Status type,Owner,Priority,Due,Estimate,Labels,Project,Next step,Updated,Source',
    )
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain('DATA-1,Rainfall refresh,Data,')
    // A value that looks like a formula is defused; a comma is quoted.
    expect(lines[1]?.endsWith(",'=IMD")).toBe(true)
    expect(lines[2]).toContain('"Rainfall, 2025 backfill"')
    // Only what the reader can see.
    const all = await call('ana', 'GET', '/core/items-export')
    expect(all.text).not.toContain('Secret thing')
  })
})

/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped JSON replies */
// Field values on items, and filtering the Items list by them.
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
    INSERT INTO teams (id, key, name, is_private) VALUES ('OPS', 'OPS', 'Operations', false), ('WEB', 'WEB', 'Web', false), ('SEC', 'SEC', 'Secret', true);
    INSERT INTO team_members (team_id, user_id, role) VALUES ('OPS', 'ana', 'admin'), ('WEB', 'ana', 'admin'), ('SEC', 'ben', 'admin');
    INSERT INTO field_defs (id, team_id, key, label, type, options, position) VALUES
      ('f1', 'OPS', 'venue', 'Venue', 'short_text', '[]', 1),
      ('f2', 'OPS', 'attendees', 'Expected attendees', 'number', '[]', 2),
      ('f3', 'OPS', 'budget_line', 'Budget line', 'pick_one', '["Events","Travel"]', 3),
      ('f4', 'OPS', 'lead', 'Lead', 'person', '[]', 4),
      ('f5', 'OPS', 'brief', 'Brief', 'link', '[]', 5),
      ('f6', 'WEB', 'budget_line', 'Budget', 'pick_one', '["Hosting"]', 1),
      ('f7', 'SEC', 'codename', 'Codename', 'short_text', '[]', 1);
  `)
  app = buildApp({ db, devAuth: true, files: memoryFileStore() })
  await app.ready()
  for (const [ref, team, title] of [
    ['a', 'OPS', 'Summit venue'],
    ['b', 'OPS', 'Team offsite'],
    ['c', 'WEB', 'Hosting renewal'],
  ] as const) {
    ids[ref] = (await call('ana', 'POST', '/core/items', { teamId: team, title })).body['item'].id
  }
})

afterAll(async () => {
  await app.close()
})

const set = (user: string, ref: string, values: object) =>
  call(user, 'PATCH', `/core/items/${ids[ref]}/fields`, { values })

describe('field values', () => {
  it('saves values that fit the field and clears them with an empty value', async () => {
    const res = await set('ana', 'a', {
      venue: 'Town Hall',
      attendees: 120,
      budget_line: 'Events',
      lead: 'ben',
      brief: 'https://example.org/brief',
    })
    expect(res.status).toBe(200)
    expect(res.body['fields']).toMatchObject({ venue: 'Town Hall', attendees: 120, lead: 'ben' })
    const cleared = await set('ana', 'a', { venue: '' })
    expect(cleared.body['fields'].venue).toBeUndefined()
    expect(cleared.body['fields'].attendees).toBe(120)
    // Priority lives in the same column and must survive.
    expect(cleared.body['fields'].priority).toBe(0)
  })

  it('refuses values that do not fit, fields the team does not have, and people who do not exist', async () => {
    expect((await set('ana', 'a', { attendees: 'many' })).body).toMatchObject({
      error: 'bad_field_value',
      field: 'Expected attendees',
    })
    expect((await set('ana', 'a', { budget_line: 'Hosting' })).status).toBe(400)
    expect((await set('ana', 'a', { brief: 'not a link' })).status).toBe(400)
    expect((await set('ana', 'a', { lead: 'nobody' })).status).toBe(400)
    expect((await set('ana', 'c', { venue: 'x' })).body['error']).toBe('unknown_field')
  })

  it('turning a field off stops edits but keeps the value', async () => {
    await call('ana', 'PUT', '/core/teams/OPS/fields/f2', { enabled: false })
    expect((await set('ana', 'a', { attendees: 5 })).body['error']).toBe('unknown_field')
    await call('ana', 'PUT', '/core/teams/OPS/fields/f2', { enabled: true })
    expect((await set('ana', 'a', { budget_line: 'Events' })).body['fields'].attendees).toBe(120)
  })

  it('needs edit rights, and hides private items', async () => {
    expect((await set('out', 'a', { venue: 'x' })).status).toBe(403)
    const secret = (await call('ben', 'POST', '/core/items', { teamId: 'SEC', title: 'S' })).body[
      'item'
    ]
    const res = await call('ana', 'PATCH', `/core/items/${secret.id}/fields`, {
      values: { codename: 'x' },
    })
    expect(res.status).toBe(404)
  })

  it('records what changed', async () => {
    const rows = await db.query<{ detail: any }>(
      "SELECT detail FROM audit_log WHERE action = 'item.fields' AND object_id = $1 ORDER BY seq",
      [ids['a']],
    )
    expect(rows[0]?.detail.changes.venue).toEqual({ from: null, to: 'Town Hall' })
    expect(rows[1]?.detail.changes.venue).toEqual({ from: 'Town Hall', to: null })
  })
})

describe('fields in the Items list', () => {
  it('lists the fields of the teams the reader can see, merged by key', async () => {
    await set('ana', 'b', { budget_line: 'Travel', attendees: 30 })
    await set('ana', 'c', { budget_line: 'Hosting' })
    const res = await call('ana', 'GET', '/core/items')
    const fields = res.body['fields'] as any[]
    expect(fields.map((f) => f.key).sort()).toEqual([
      'attendees',
      'brief',
      'budget_line',
      'lead',
      'venue',
    ])
    const budget = fields.find((f) => f.key === 'budget_line')
    expect(budget.options).toEqual(['Events', 'Travel', 'Hosting'])
    expect(budget.teamIds).toEqual(['OPS', 'WEB'])
    expect(res.body['fieldFacets'].budget_line).toEqual({ Events: 1, Travel: 1, Hosting: 1 })
    expect(res.body['items'][0].fields).toBeDefined()
  })

  it('filters by field values and never by a field the reader cannot see', async () => {
    const titles = async (query: string) =>
      (
        (await call('ana', 'GET', `/core/items?sort=key&dir=asc&${query}`)).body['items'] as any[]
      ).map((i) => i.title)
    expect(await titles('cf.budget_line=Events,Hosting')).toEqual([
      'Summit venue',
      'Hosting renewal',
    ])
    expect(await titles('cf.attendees=100,')).toEqual(['Summit venue'])
    expect(await titles('cf.attendees=,100')).toEqual(['Team offsite'])
    expect(await titles('cf.lead=ben')).toEqual(['Summit venue'])
    expect(await titles('cf.brief=example.org')).toEqual(['Summit venue'])
    expect(await titles('cf.codename=x')).toEqual([])
  })
})

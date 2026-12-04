/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped JSON replies */
// People and teams for org admins, the first admin, and the public sign-in settings
// (specs/people-admin.md, DRAFT).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { ensureFirstAdmin, nameFromEmail } from '../src/bootstrap.js'
import { createPgliteDb, type Db } from '../src/db/db.js'
import { migrate } from '../src/db/migrations.js'
import { memoryFileStore } from '../src/files.js'
import type { Inviter } from '../src/invites.js'

let db: Db
let app: FastifyInstance
const sent: string[] = []
const invite: Inviter = async (email, options) => {
  if (email.startsWith('bounce')) throw new Error('mail refused')
  sent.push(`${options?.resend ? 'resend' : 'invite'}:${email}`)
  return options?.resend ? 'resent' : 'invited'
}

async function call(
  user: string | null,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) {
  const res = await app.inject({
    method,
    url,
    headers: user ? { 'x-dev-user': user } : {},
    ...(payload ? { payload } : {}),
  })
  return { status: res.statusCode, body: res.json() as Record<string, any> }
}

beforeAll(async () => {
  db = await createPgliteDb()
  await migrate(db)
  app = buildApp({
    db,
    devAuth: true,
    files: memoryFileStore(),
    invite,
    publicConfig: { auth: { domain: 'https://example.auth.test', clientId: 'client-1' } },
  })
  await app.ready()
})

afterAll(async () => {
  await app.close()
})

let adminId = ''

describe('the first admin', () => {
  it('is added and invited once, when the database has nobody', async () => {
    expect(await ensureFirstAdmin(db, undefined, invite)).toEqual({ created: false })
    expect(await ensureFirstAdmin(db, 'not an email', invite)).toEqual({ created: false })
    expect(await ensureFirstAdmin(db, ' Asha.Rao@Example.org ', invite)).toEqual({
      created: true,
      invite: 'invited',
    })
    expect(await ensureFirstAdmin(db, 'someone.else@example.org', invite)).toEqual({
      created: false,
    })
    const users = await db.query<{ id: string; name: string; email: string; org_role: string }>(
      'SELECT id, name, email, org_role FROM users',
    )
    expect(users).toHaveLength(1)
    expect(users[0]).toMatchObject({
      name: 'Asha Rao',
      email: 'asha.rao@example.org',
      org_role: 'org_admin',
    })
    adminId = users[0]?.id ?? ''
    expect(sent).toEqual(['invite:asha.rao@example.org'])
    expect(nameFromEmail('grithwikr+work@gmail.com')).toBe('Grithwikr Work')
  })
})

describe('sign-in settings for the web app', () => {
  it('are public, so the page can read them before anyone is signed in', async () => {
    const res = await call(null, 'GET', '/config')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      auth: { domain: 'https://example.auth.test', clientId: 'client-1' },
    })
  })
})

describe('requests that go around CloudFront', () => {
  it('are refused when an origin secret is set, except the health check', async () => {
    const guarded = buildApp({
      db,
      devAuth: true,
      files: memoryFileStore(),
      originSecret: 's3cret',
    })
    await guarded.ready()
    const get = (url: string, headers: Record<string, string> = {}) =>
      guarded.inject({ method: 'GET', url, headers })
    expect((await get('/config')).statusCode).toBe(403)
    expect((await get('/config', { 'x-wm-origin': 'wrong' })).statusCode).toBe(403)
    expect((await get('/config', { 'x-wm-origin': 's3cret' })).statusCode).toBe(200)
    expect((await get('/health')).statusCode).toBe(200)
    await guarded.close()
  })
})

describe('people and teams', () => {
  let benId = ''

  it('adds a person and sends the invitation together', async () => {
    const res = await call(adminId, 'POST', '/core/admin/people', {
      name: ' Ben Ortiz ',
      email: 'Ben.Ortiz@Example.org',
      orgRole: 'member',
    })
    expect(res.status).toBe(201)
    expect(res.body['invitation']).toBe('invited')
    benId = res.body['id']
    expect(sent.at(-1)).toBe('invite:ben.ortiz@example.org')
    const again = await call(adminId, 'POST', '/core/admin/people', {
      name: 'Ben again',
      email: 'ben.ortiz@example.org',
      orgRole: 'member',
    })
    expect(again.body['error']).toBe('email_in_use')
  })

  it('keeps the person when the invitation fails, and can send it again', async () => {
    const res = await call(adminId, 'POST', '/core/admin/people', {
      name: 'Bounce',
      email: 'bounce@example.org',
      orgRole: 'viewer',
    })
    expect(res.status).toBe(201)
    expect(res.body['invitation']).toBe('failed')
    expect(
      (await call(adminId, 'POST', `/core/admin/people/${res.body['id']}/invite`)).status,
    ).toBe(502)
    expect(
      (await call(adminId, 'POST', `/core/admin/people/${benId}/invite`)).body['invitation'],
    ).toBe('resent')
  })

  it('creates a team with its stages and manages who is in it', async () => {
    expect(
      (await call(adminId, 'POST', '/core/admin/teams', { key: 'data', name: 'Data' })).status,
    ).toBe(201)
    expect(
      (await call(adminId, 'POST', '/core/admin/teams', { key: 'DATA', name: 'Again' })).body[
        'error'
      ],
    ).toBe('team_exists')
    expect(
      (await call(adminId, 'POST', '/core/admin/teams', { key: 'D1', name: 'Bad key' })).status,
    ).toBe(400)
    const stages = await db.query("SELECT 1 FROM stages WHERE team_id = 'DATA'")
    expect(stages.length).toBeGreaterThan(3)

    expect(
      (await call(adminId, 'PUT', `/core/admin/teams/DATA/members/${benId}`, { role: 'member' }))
        .status,
    ).toBe(200)
    expect(
      (await call(adminId, 'PUT', `/core/admin/teams/DATA/members/${benId}`, { role: 'admin' }))
        .status,
    ).toBe(200)
    const list = (await call(adminId, 'GET', '/core/admin/people')).body
    const ben = (list['people'] as any[]).find((p) => p.id === benId)
    expect(ben).toMatchObject({
      email: 'ben.ortiz@example.org',
      signedIn: false,
      teams: [{ teamId: 'DATA', role: 'admin' }],
    })
    expect(list['teams']).toEqual([{ id: 'DATA', key: 'DATA', name: 'Data', isPrivate: false }])
    // Ben can now create items in the new team.
    expect(
      (await call(benId, 'POST', '/core/items', { teamId: 'DATA', title: 'First item' })).status,
    ).toBe(201)
    expect((await call(adminId, 'DELETE', `/core/admin/teams/DATA/members/${benId}`)).status).toBe(
      200,
    )
    expect(
      (await call(adminId, 'PUT', '/core/admin/teams/NOPE/members/x', { role: 'member' })).status,
    ).toBe(404)
  })

  it('never leaves the organisation without an admin', async () => {
    const demote = await call(adminId, 'PATCH', `/core/admin/people/${adminId}`, {
      orgRole: 'member',
    })
    expect(demote.body['error']).toBe('last_admin')
    expect(
      (
        await call(adminId, 'PATCH', `/core/admin/people/${benId}`, {
          orgRole: 'org_admin',
          name: 'Ben O.',
        })
      ).status,
    ).toBe(200)
    expect(
      (await call(adminId, 'PATCH', `/core/admin/people/${adminId}`, { orgRole: 'member' })).status,
    ).toBe(200)
  })

  it('is closed to everyone who is not an org admin', async () => {
    // The first admin was just made a member.
    expect((await call(adminId, 'GET', '/core/admin/people')).status).toBe(403)
    expect(
      (await call(adminId, 'POST', '/core/admin/teams', { key: 'OPS', name: 'Ops' })).status,
    ).toBe(403)
    expect((await call(null, 'GET', '/core/admin/people')).status).toBe(401)
    expect((await call(benId, 'GET', '/core/admin/people')).status).toBe(200)
  })
})

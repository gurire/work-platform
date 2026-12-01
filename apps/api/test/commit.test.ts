/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped JSON replies */
// Commitments (specs/commitments.md, DRAFT): next step, waiting-on, freshness, decisions.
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
    INSERT INTO teams (id, key, name, is_private) VALUES ('DATA', 'DATA', 'Data', false), ('SEC', 'SEC', 'Secret', true);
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
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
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

describe('next step and waiting-on', () => {
  it('saves a next step, trims it, and counts as confirming the status', async () => {
    const item = await newItem('ana', 'DATA', 'Refresh the extract')
    expect(item['nextStep']).toBeNull()
    expect(item['waitingOn']).toBeNull()
    await db.query(
      "UPDATE work_items SET confirmed_at = now() - interval '20 days' WHERE id = $1",
      [item['id']],
    )
    await db.query(
      "UPDATE stage_history SET entered_at = now() - interval '20 days' WHERE item_id = $1",
      [item['id']],
    )
    const stale = await call('ana', 'GET', `/core/items/${item['id']}`)
    expect(Date.now() - Date.parse(stale.body['item'].confirmedAt)).toBeGreaterThan(19 * 86_400_000)

    const res = await call('ana', 'PATCH', `/core/items/${item['id']}/commitment`, {
      nextStep: '  Run the totals check  ',
    })
    expect(res.status).toBe(200)
    expect(res.body['item'].nextStep).toBe('Run the totals check')
    expect(Date.now() - Date.parse(res.body['item'].confirmedAt)).toBeLessThan(60_000)

    const cleared = await call('ana', 'PATCH', `/core/items/${item['id']}/commitment`, {
      nextStep: '   ',
    })
    expect(cleared.body['item'].nextStep).toBeNull()
  })

  it('sets waiting-on, tells that person, and lists the item for them', async () => {
    const item = await newItem('ana', 'DATA', 'Collect the source files')
    await call('ana', 'PATCH', `/items/${item['id']}`, { assigneeId: 'ana' })
    const res = await call('ana', 'PATCH', `/core/items/${item['id']}/commitment`, {
      waitingOn: 'ben',
    })
    expect(res.status).toBe(200)
    expect(res.body['item'].waitingOn).toBe('ben')
    expect(res.body['item'].waitingSince).toBeTruthy()

    const waiting = await call('ben', 'GET', '/core/me/waiting')
    expect(waiting.body['items'].map((i: any) => i.id)).toEqual([item['id']])
    const inbox = await call('ben', 'GET', '/inbox')
    expect(inbox.body['entries'].some((e: any) => e.kind === 'waiting_on')).toBe(true)

    const none = await call('ana', 'PATCH', `/core/items/${item['id']}/commitment`, {
      waitingOn: null,
    })
    expect(none.body['item'].waitingOn).toBeNull()
    expect(none.body['item'].waitingSince).toBeNull()
    expect((await call('ben', 'GET', '/core/me/waiting')).body['items']).toEqual([])
  })

  it('refuses waiting on the owner or on someone who does not exist', async () => {
    const item = await newItem('ana', 'DATA', 'Owned by Ana')
    await call('ana', 'PATCH', `/items/${item['id']}`, { assigneeId: 'ana' })
    const own = await call('ana', 'PATCH', `/core/items/${item['id']}/commitment`, {
      waitingOn: 'ana',
    })
    expect(own.status).toBe(400)
    expect(own.body['error']).toBe('waiting_on_owner')
    const ghost = await call('ana', 'PATCH', `/core/items/${item['id']}/commitment`, {
      waitingOn: 'nobody',
    })
    expect(ghost.status).toBe(400)
  })

  it('clears the next step and waiting-on when the item is finished', async () => {
    const item = await newItem('ana', 'DATA', 'Soon done')
    await call('ana', 'PATCH', `/core/items/${item['id']}/commitment`, {
      nextStep: 'Send it',
      waitingOn: 'ben',
    })
    const moved = await call('ana', 'PATCH', `/items/${item['id']}`, { statusId: 'done' })
    expect(moved.status).toBe(200)
    const after = await call('ana', 'GET', `/core/items/${item['id']}`)
    expect(after.body['item'].nextStep).toBeNull()
    expect(after.body['item'].waitingOn).toBeNull()
  })

  it('lets a member confirm a status, but not someone outside the team', async () => {
    const item = await newItem('ana', 'DATA', 'Confirm me')
    await db.query("UPDATE work_items SET confirmed_at = now() - interval '9 days' WHERE id = $1", [
      item['id'],
    ])
    await db.query(
      "UPDATE stage_history SET entered_at = now() - interval '9 days' WHERE item_id = $1",
      [item['id']],
    )
    expect((await call('out', 'POST', `/core/items/${item['id']}/confirm`)).status).toBe(403)
    expect(
      (await call('out', 'PATCH', `/core/items/${item['id']}/commitment`, { nextStep: 'x' }))
        .status,
    ).toBe(403)
    const ok = await call('ben', 'POST', `/core/items/${item['id']}/confirm`)
    expect(ok.status).toBe(200)
    expect(Date.now() - Date.parse(ok.body['item'].confirmedAt)).toBeLessThan(60_000)
  })

  it('hides items in a private team', async () => {
    const secret = await newItem('ben', 'SEC', 'Secret work')
    expect(
      (await call('ana', 'PATCH', `/core/items/${secret['id']}/commitment`, { nextStep: 'x' }))
        .status,
    ).toBe(404)
    await call('ben', 'PATCH', `/core/items/${secret['id']}/commitment`, { waitingOn: 'ana' })
    // Ana is being waited on, but cannot see the private team, so the item is not listed.
    expect((await call('ana', 'GET', '/core/me/waiting')).body['items']).toEqual([])
  })
})

describe('decision log', () => {
  it('records, lists by item and by project, and removes a decision', async () => {
    const item = await newItem('ana', 'DATA', 'Pick the source of truth', { projectId: 'p1' })
    const made = await call('ana', 'POST', `/core/items/${item['id']}/decisions`, {
      title: ' Use the ledger, not the CRM ',
      reason: 'CRM figures leave out adjustments.',
      decidedBy: 'ben',
      decidedOn: '2026-11-24',
    })
    expect(made.status).toBe(201)
    expect(made.body['decision']).toMatchObject({
      title: 'Use the ledger, not the CRM',
      decidedBy: 'ben',
      decidedOn: '2026-11-24',
      itemKey: item['key'],
    })

    const onItem = await call('ben', 'GET', `/core/items/${item['id']}/decisions`)
    expect(onItem.body['decisions']).toHaveLength(1)
    expect(onItem.body['canAdd']).toBe(true)
    expect((await call('out', 'GET', `/core/items/${item['id']}/decisions`)).body['canAdd']).toBe(
      false,
    )
    const onProject = await call('out', 'GET', '/core/projects/p1/decisions')
    expect(onProject.body['decisions'].map((d: any) => d.id)).toEqual([made.body['decision'].id])

    expect(
      (await call('out', 'POST', `/core/items/${item['id']}/decisions`, { title: 'No' })).status,
    ).toBe(403)
    expect(
      (await call('out', 'DELETE', `/core/decisions/${made.body['decision'].id}`)).status,
    ).toBe(403)
    expect(
      (await call('ana', 'DELETE', `/core/decisions/${made.body['decision'].id}`)).status,
    ).toBe(200)
    expect(
      (await call('ana', 'GET', `/core/items/${item['id']}/decisions`)).body['decisions'],
    ).toEqual([])
    const kept = await db.query('SELECT 1 FROM decisions WHERE deleted_at IS NOT NULL')
    expect(kept).toHaveLength(1)
  })

  it('keeps a private team’s decisions out of the project list for others', async () => {
    const secret = await newItem('ben', 'SEC', 'Secret choice', { projectId: 'p1' })
    await call('ben', 'POST', `/core/items/${secret['id']}/decisions`, { title: 'Rotate keys now' })
    const forAna = await call('ana', 'GET', '/core/projects/p1/decisions')
    expect(forAna.body['decisions'].some((d: any) => d.title === 'Rotate keys now')).toBe(false)
    const forBen = await call('ben', 'GET', '/core/projects/p1/decisions')
    expect(forBen.body['decisions'].some((d: any) => d.title === 'Rotate keys now')).toBe(true)
    expect((await call('ana', 'GET', `/core/items/${secret['id']}/decisions`)).status).toBe(404)
  })

  it('needs a title', async () => {
    const item = await newItem('ana', 'DATA', 'Empty decision')
    expect(
      (await call('ana', 'POST', `/core/items/${item['id']}/decisions`, { title: '   ' })).status,
    ).toBe(400)
  })
})

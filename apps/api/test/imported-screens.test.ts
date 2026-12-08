/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped JSON replies */
// How imported things show in the app (specs/import.md, DRAFT), against a made-up bundle.
import { rmSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { createPgliteDb, type Db } from '../src/db/db.js'
import { migrate } from '../src/db/migrations.js'
import { seedDevData } from '../src/db/seed.js'
import { memoryFileStore } from '../src/files.js'
import { folderBundle } from '../src/import/bundle.js'
import { runImport } from '../src/import/run.js'
import { writeFakeBundle, type FakeBundle } from './import/fake-bundle.js'

let db: Db
let app: FastifyInstance
let bundle: FakeBundle

async function call(method: 'GET' | 'PATCH' | 'POST' | 'DELETE', url: string, payload?: object) {
  const res = await app.inject({
    method,
    url,
    headers: { 'x-dev-user': 'owner' },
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

beforeAll(async () => {
  db = await createPgliteDb()
  await migrate(db)
  await db.query(
    "INSERT INTO users (id, name, org_role) VALUES ('owner', 'Olive Owner', 'org_admin')",
  )
  const files = memoryFileStore()
  bundle = writeFakeBundle()
  await runImport(db, folderBundle(bundle.dir), { mode: 'apply', batchId: 'screens', files })
  app = buildApp({ db, devAuth: true, files })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
  rmSync(bundle.dir, { recursive: true, force: true })
})

describe('imported things in the app', () => {
  it('marks placeholder people, and leaves them out of People & teams', async () => {
    const { body } = await call('GET', '/people')
    const ann = body.people.find((p: any) => p.name === 'Ann Example')
    const bob = body.people.find((p: any) => p.name === 'Bob Sample')
    expect(ann.placeholder).toBe(true)
    expect(bob).toMatchObject({ placeholder: true, former: true })
    expect(body.people.find((p: any) => p.name === 'Olive Owner').placeholder).toBeUndefined()
    const admin = await call('GET', '/core/admin/people')
    expect(admin.body.people.map((p: any) => p.name)).toEqual(['Olive Owner'])
  })

  it('opens an item by a former key, and finds it in a search', async () => {
    const old = await call('GET', '/core/items/fold-902')
    expect(old.status).toBe(200)
    expect(old.body.item.key).toBe('FB2-902')
    const list = await call('GET', '/core/items?q=FOLD-901')
    expect(list.body.items.map((i: any) => i.key)).toEqual(['FB2-901'])
    expect((await call('GET', '/core/items/FOLD-999')).status).toBe(404)
  })

  it('shows what an item brought with it', async () => {
    const { status, body } = await call('GET', '/core/items/FA-1/imported')
    expect(status).toBe(200)
    expect(body.source).toBe('jira')
    expect(body.details).toMatchObject({ type: 'Epic', priority: 'Highest', statusThere: 'Review' })
    expect(body.external).toEqual([
      {
        system: 'userback',
        id: '777001',
        url: 'https://example.test/fb/777001',
        status: 'Resolved',
        present: true,
        matchedBy: 'id',
      },
    ])
    const logged = await call('GET', '/core/items/FA-2/imported')
    expect(logged.body.worklogs.map((w: any) => w.minutes)).toEqual([90, 2])
    expect(logged.body.totalMinutes).toBe(92)
    const former = await call('GET', '/core/items/FB2-900/imported')
    expect(former.body.formerKeys).toEqual(['FOLD-900'])
  })

  it('shows imported history as it was written, marked as imported', async () => {
    const { body } = await call('GET', '/core/items/FA-1/activity')
    const imported = body.entries.filter((e: any) => e.imported)
    expect(imported).toHaveLength(3)
    expect(imported.map((e: any) => [e.field, e.label, e.before, e.after]).sort()).toEqual(
      [
        ['imported:assignee', 'Assignee', null, 'Ann Example'],
        ['imported:status', 'Status', 'Parked', 'Testing'],
        ['imported:status', 'Status', 'Testing', 'Review'],
      ].sort(),
    )
  })

  it('reads a blocks link from both ends', async () => {
    const from = await call('GET', '/core/items/FA-1/links')
    expect(from.body.links.map((l: any) => `${l.label} ${l.item.key}`).sort()).toEqual([
      'Blocks FA-2',
      'Relates to FA-2',
      'Relates to FA-3',
    ])
    const to = await call('GET', '/core/items/FA-2/links')
    expect(to.body.links.map((l: any) => `${l.label} ${l.item.key}`).sort()).toEqual([
      'Blocked by FA-1',
      'Relates to FA-1',
    ])
  })

  it('gives a development database sample people beside an import, and leaves the import alone', async () => {
    const other = await createPgliteDb()
    await migrate(other)
    await runImport(other, folderBundle(bundle.dir), {
      mode: 'apply',
      batchId: 'beside',
      files: memoryFileStore(),
    })
    const snapshot = () =>
      other.query(
        `SELECT w.key, w.assignee_id, w.created_at, w.updated_at, w.status_id, w.fields,
           (SELECT count(*)::int FROM stage_history h WHERE h.item_id = w.id) AS passes
         FROM work_items w ORDER BY w.key`,
      )
    const before = await snapshot()
    await seedDevData(other, 20, 5)
    const [people] = await other.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM users WHERE kind = 'person'",
    )
    expect(people!.n).toBeGreaterThan(0)
    // No sample items, and nothing about the imported ones has changed.
    expect(await snapshot()).toEqual(before)
    await other.close()
  })

  it('keeps imported comments read-only, for everyone', async () => {
    const { body } = await call('GET', '/items/FA-1/comments')
    expect(body.comments).toHaveLength(3)
    for (const c of body.comments) {
      expect(c.imported).toBe(true)
      expect(c.canEdit).toBe(false)
      expect(c.canDelete).toBe(false)
    }
    const id = body.comments[0].id
    expect((await call('PATCH', `/comments/${id}`, { body: 'changed' })).status).toBe(403)
    expect((await call('DELETE', `/comments/${id}`)).status).toBe(403)
    // A comment written in the app on the same item is the author's own, as ever.
    const added = await call('POST', '/items/FA-1/comments', { body: 'written here' })
    expect(added.status).toBeLessThan(300)
    const after = await call('GET', '/items/FA-1/comments')
    const mine = after.body.comments.find((c: any) => !c.imported)
    expect(mine).toMatchObject({ canEdit: true, canDelete: true })
    expect(after.body.comments.filter((c: any) => c.imported)).toHaveLength(3)
  })

  it('says who created an imported item, and when it was created and last updated', async () => {
    const { body } = await call('GET', '/core/items/FA-1/imported')
    const [bob] = await db.query<{ id: string }>("SELECT id FROM users WHERE name = 'Bob Sample'")
    expect(body.details.creatorId).toBe(bob!.id)
    expect(body.details.createdAt).toBe('2024-03-01T09:00:00.000Z')
    expect(body.details.updatedAt).toBe('2024-03-05T10:30:00.000Z')
  })

  it('gives a placeholder nothing new to own', async () => {
    const [ann] = await db.query<{ id: string }>("SELECT id FROM users WHERE name = 'Ann Example'")
    const [bob] = await db.query<{ id: string }>("SELECT id FROM users WHERE name = 'Bob Sample'")
    const refused = await call('PATCH', '/items/FA-40', { assigneeId: bob!.id })
    expect(refused.status).toBe(400)
    // The placeholder that already owns it may stay, and a real person can take over.
    expect((await call('PATCH', '/items/FA-40', { assigneeId: ann!.id })).status).toBeLessThan(300)
    expect((await call('PATCH', '/items/FA-40', { assigneeId: 'owner' })).status).toBeLessThan(300)
  })
})

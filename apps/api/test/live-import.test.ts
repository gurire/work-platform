/* eslint-disable @typescript-eslint/no-explicit-any -- the script is plain JavaScript */
// The command an owner runs to import on the server (scripts/live-import.mjs).
import { beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { createPgliteDb } from '../src/db/db.js'
import { migrate } from '../src/db/migrations.js'
import { memoryFileStore, type FileStore } from '../src/files.js'
import { openBundle, type BundleSource } from '../src/import/bundle.js'
import { runImport } from '../src/import/run.js'
import { writeFakeBundle } from './import/fake-bundle.js'

let script: any
beforeAll(async () => {
  const path = new URL('../../../scripts/live-import.mjs', import.meta.url).href
  script = await import(path)
})

describe('the live import command', () => {
  it('builds the server commands from fixed text, the bucket and the batch only', () => {
    const target = { bucket: 'files-bucket', batch: 'live-1', force: false }
    expect(script.serverCommands('dry-run', target)).toEqual([
      'docker exec wm-api node dist/import/cli.js --bundle s3://files-bucket/imports/live-1/',
    ])
    expect(script.serverCommands('apply', target)).toEqual([
      '/opt/wm/backup.sh',
      'docker exec wm-api node dist/import/cli.js --bundle s3://files-bucket/imports/live-1/ --apply --batch live-1',
    ])
    expect(script.serverCommands('verify', target)[0]).toMatch(/--verify --check-files$/)
    expect(script.serverCommands('remove', { ...target, force: true })).toEqual([
      'docker exec wm-api node dist/import/cli.js --remove-batch live-1 --force',
    ])
  })

  it('recognises the app restarting after a deploy', () => {
    expect(
      script.appIsRestarting(
        'OCI runtime exec failed: exec failed: cannot exec in a stopped container: unknown',
      ),
    ).toBe(true)
    expect(script.appIsRestarting('Error response from daemon: No such container: wm-api')).toBe(
      true,
    )
    expect(script.appIsRestarting('Verified: everything matches.')).toBe(false)
  })

  it('refuses a batch ID that could change the command', () => {
    for (const batch of ['live 1', 'x; rm -rf /', '../up', 'A', ''])
      expect(() => script.parseArgs(['apply', '--batch', batch])).toThrow(/batch/)
    expect(script.parseArgs(['apply', '--batch', 'live-1'])).toMatchObject({
      action: 'apply',
      batch: 'live-1',
      env: 'dev',
      profile: 'wm-admin',
      region: 'ap-south-1',
    })
    expect(() => script.parseArgs(['upload', '--batch', 'live-1'])).toThrow(/bundle/)
    expect(() => script.parseArgs(['deploy', '--batch', 'live-1'])).toThrow(/what to do/)
  })
})

describe('a bundle in cloud storage', () => {
  it('is recognised by its address', async () => {
    expect((await openBundle('s3://some-bucket/imports/live-1/')).label).toBe('s3')
    expect((await openBundle('/tmp/anywhere')).label).toBe('folder')
  })

  it('has its attachments copied in place, not read through the server', async () => {
    const bundle = writeFakeBundle()
    const db = await createPgliteDb()
    await migrate(db)
    const folder = await openBundle(bundle.dir)
    const inCloud: BundleSource = {
      ...folder,
      location: (file) => ({
        bucket: 'upload-bucket',
        key: `imports/t/${file.replace(/^files\//, 'files/')}`,
      }),
      fileBytes: () => Promise.reject(new Error('the bytes must not be read')),
    }
    const copies: string[] = []
    const store: FileStore = {
      ...memoryFileStore(),
      put: () => Promise.reject(new Error('nothing may be uploaded from here')),
      copyFrom: async (from, key) => {
        copies.push(`${from.bucket}/${from.key} -> ${key}`)
      },
    }
    const report = await runImport(db, inCloud, { mode: 'apply', batchId: 'cloud', files: store })
    expect(report.tally('attachment').created).toBe(2)
    expect(copies).toEqual([
      'upload-bucket/imports/t/files/50001 -> import/jira/FA/FA-1/50001/picture.png',
      'upload-bucket/imports/t/50002 -> import/jira/FA/FA-1/50002/notes_of_a meeting.docx',
    ])
    await db.close()
  })
})

describe('signed file addresses', () => {
  let app: FastifyInstance
  const signed: unknown[] = []

  it('are handed out only to someone who may see the item, and only where the store has them', async () => {
    const db = await createPgliteDb()
    await migrate(db)
    await db.query(
      "INSERT INTO users (id, name, org_role) VALUES ('owner', 'Olive Owner', 'org_admin')",
    )
    await db.query("INSERT INTO users (id, name, org_role) VALUES ('guest', 'Gus Guest', 'viewer')")
    await db.query(
      "INSERT INTO teams (id, key, name, is_private) VALUES ('SEC', 'SEC', 'Secret', true)",
    )
    await db.query(
      "INSERT INTO team_members (team_id, user_id, role) VALUES ('SEC', 'owner', 'admin')",
    )
    await db.query(
      `INSERT INTO work_items (id, key, kind, title, status_id, status_category, team_id)
       VALUES ('i1', 'SEC-1', 'task', 'An item', 'backlog', 'todo', 'SEC')`,
    )
    await db.query(
      `INSERT INTO attachments (id, item_id, name, content_type, size_bytes, storage_key, uploaded_by)
       VALUES ('a1', 'i1', 'report final.pdf', 'application/pdf', 10, 'SEC/i1/a1', 'owner')`,
    )
    const plain = memoryFileStore()
    const withLinks: FileStore = {
      ...plain,
      signedUrl: async (key, file) => {
        signed.push({ key, ...file })
        return `https://storage.example.test/${key}?signature=x`
      },
    }
    const get = async (files: FileStore, user: string, url: string) => {
      app = buildApp({ db, devAuth: true, files })
      await app.ready()
      const res = await app.inject({ method: 'GET', url, headers: { 'x-dev-user': user } })
      await app.close()
      return {
        status: res.statusCode,
        body: res.body ? JSON.parse(res.body) : {},
        headers: res.headers,
      }
    }

    const ok = await get(withLinks, 'owner', '/core/attachments/a1/link')
    expect(ok.status).toBe(200)
    expect(ok.body).toEqual({
      url: 'https://storage.example.test/SEC/i1/a1?signature=x',
      expiresIn: 60,
    })
    expect(ok.headers['cache-control']).toBe('no-store')
    expect(signed[0]).toEqual({
      key: 'SEC/i1/a1',
      name: 'report final.pdf',
      contentType: 'application/pdf',
      seconds: 60,
    })

    const picture = await get(withLinks, 'owner', '/core/attachments/a1/link?for=picture')
    expect(picture.body.expiresIn).toBe(600)

    // Someone who cannot see the team gets no address at all.
    const count = signed.length
    const refused = await get(withLinks, 'guest', '/core/attachments/a1/link')
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(signed).toHaveLength(count)

    // A store without signed addresses (a development machine) says so; the page then streams.
    expect((await get(plain, 'owner', '/core/attachments/a1/link')).body).toEqual({
      url: null,
      expiresIn: 0,
    })
    expect((await get(withLinks, 'owner', '/core/attachments/nope/link')).status).toBe(404)
    await db.close()
  })
})

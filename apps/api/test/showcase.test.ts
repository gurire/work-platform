import { describe, expect, it } from 'vitest'
import { INBOX_KINDS } from '@wm/shared'
import { createPgliteDb } from '../src/db/db.js'
import { migrate } from '../src/db/migrations.js'
import { seedDevData } from '../src/db/seed.js'
import { SAMPLE_FILES, samplePng, writeSampleFiles } from '../src/db/seed-showcase.js'
import { memoryFileStore } from '../src/files.js'

/** The showcase exists so every screen has data: check it really covers each kind of thing. */
describe('showcase sample data', () => {
  it('fills every inbox kind, request status, run state and file', async () => {
    const db = await createPgliteDb()
    await migrate(db)
    await seedDevData(db, 40, 10)
    const count = async (sql: string) => Number((await db.query<{ n: string }>(sql))[0]?.n)

    const kinds = await db.query<{ kind: string }>(
      "SELECT DISTINCT kind FROM inbox WHERE user_id = 'user-1'",
    )
    expect(kinds.map((k) => k.kind).sort()).toEqual([...INBOX_KINDS].sort())

    const statuses = await db.query<{ status: string }>('SELECT DISTINCT status FROM requests')
    expect(statuses.map((s) => s.status).sort()).toEqual(
      ['accepted', 'declined', 'needs_info', 'new'].sort(),
    )
    expect(await count('SELECT count(*) AS n FROM item_runs WHERE ended_at IS NULL')).toBe(2)
    expect(await count("SELECT count(*) AS n FROM item_runs WHERE outcome = 'cancelled'")).toBe(1)
    expect(await count('SELECT count(*) AS n FROM item_schedules WHERE pending_start')).toBe(1)
    expect(await count('SELECT count(*) AS n FROM work_items WHERE parent_id IS NOT NULL')).toBe(6)
    expect(await count("SELECT count(*) AS n FROM review_rounds WHERE state = 'open'")).toBe(2)
    expect(await count('SELECT count(*) AS n FROM projects WHERE archived_at IS NOT NULL')).toBe(1)
    // An item's current run is the open one, or the last finished one.
    expect(
      await count(`SELECT count(*) AS n FROM work_items w
        WHERE current_run IS NOT NULL AND current_run <> (SELECT max(number) FROM item_runs r WHERE r.item_id = w.id)`),
    ).toBe(0)

    const files = memoryFileStore()
    await writeSampleFiles(db, files)
    const rows = await db.query<{ storage_key: string; size_bytes: number }>(
      'SELECT storage_key, size_bytes FROM attachments',
    )
    expect(rows).toHaveLength(SAMPLE_FILES.length)
    for (const row of rows) expect((await files.get(row.storage_key))?.length).toBe(row.size_bytes)
    expect(samplePng().subarray(1, 4).toString('ascii')).toBe('PNG')
  })
})

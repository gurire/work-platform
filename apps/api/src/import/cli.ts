/**
 * The import command (docs/import-plan.md, section 6.2).
 *
 *   --bundle <folder>          the Import_Bundle folder, read in place, or s3://bucket/folder
 *   (no mode)                  dry run: validate and report, write nothing
 *   --apply --batch <id>       the real run
 *   --verify                   acceptance checks against the database
 *   --remove-batch <id>        remove what a batch created (--force if items were changed since)
 *   --team <KEY>               limit to one team; may be repeated
 *   --report <file>            where to write the report (default: the system's temp folder)
 *   --check-files              with --verify, also read back every stored attachment
 *
 * It prints counts and finding codes only. Ticket text never reaches the terminal or the report.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createPgliteDb, type Db } from '../db/db.js'
import { migrate } from '../db/migrations.js'
import { createPgDb } from '../db/pg.js'
import { diskFileStore, s3FileStore, type FileStore } from '../files.js'
import { openBundle } from './bundle.js'
import { JIRA_SKIP_FIELDS, JIRA_STAGES } from './jira-plan.js'
import { removeBatch, RemoveBlocked } from './remove.js'
import type { Report } from './report.js'
import { ImportBlocked, runImport } from './run.js'
import { verifyImport } from './verify.js'

interface Args {
  bundle?: string
  apply: boolean
  verify: boolean
  force: boolean
  checkFiles: boolean
  batch?: string
  removeBatch?: string
  report?: string
  teams: string[]
}

function parse(argv: string[]): Args {
  const args: Args = { apply: false, verify: false, force: false, checkFiles: false, teams: [] }
  const value = (i: number, flag: string) => {
    const v = argv[i]
    if (!v || v.startsWith('--')) throw new Error(`${flag} needs a value`)
    return v
  }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!
    if (flag === '--') continue
    else if (flag === '--apply') args.apply = true
    else if (flag === '--dry-run') args.apply = false
    else if (flag === '--verify') args.verify = true
    else if (flag === '--force') args.force = true
    else if (flag === '--check-files') args.checkFiles = true
    else if (flag === '--bundle') args.bundle = value(++i, flag)
    else if (flag === '--batch') args.batch = value(++i, flag)
    else if (flag === '--remove-batch') args.removeBatch = value(++i, flag)
    else if (flag === '--report') args.report = value(++i, flag)
    else if (flag === '--team') args.teams.push(value(++i, flag).toUpperCase())
    else throw new Error(`Unknown option ${flag}`)
  }
  return args
}

/** The same database the API would open with these settings. */
async function openDb(): Promise<{ db: Db; local: boolean }> {
  const host = process.env['DATABASE_HOST']
  const url =
    process.env['DATABASE_URL'] ??
    (host
      ? `postgres://${encodeURIComponent(process.env['DATABASE_USER'] ?? '')}:${encodeURIComponent(process.env['DATABASE_PASSWORD'] ?? '')}@${host}:${process.env['DATABASE_PORT'] ?? '5432'}/${process.env['DATABASE_NAME'] ?? 'workplatform'}`
      : undefined)
  if (url)
    return { db: createPgDb(url, { ssl: process.env['DATABASE_SSL'] !== 'off' }), local: false }
  const dataDir = process.env['WM_DATA_DIR'] ?? '.data/pglite'
  mkdirSync(dataDir, { recursive: true })
  return { db: await createPgliteDb(dataDir), local: true }
}

async function openFiles(): Promise<FileStore> {
  return process.env['WM_FILES_BUCKET']
    ? await s3FileStore(process.env['WM_FILES_BUCKET'])
    : diskFileStore(process.env['WM_FILES_DIR'] ?? '.data/files')
}

function save(report: Report, name: string, file: string | undefined): string {
  const path = resolve(
    file ?? join(tmpdir(), `import-${name}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`),
  )
  writeFileSync(path, JSON.stringify(report, null, 2))
  return path
}

async function main(): Promise<number> {
  const args = parse(process.argv.slice(2))
  const say = (line: string) => console.log(line)
  const { db, local } = await openDb()
  try {
    // A local database is brought up to date here; a deployed one is migrated by the API.
    if (local) await migrate(db)
    const teams = args.teams.length > 0 ? { teams: args.teams } : {}

    if (args.removeBatch) {
      try {
        const report = await removeBatch(db, args.removeBatch, { force: args.force })
        report.summary().forEach(say)
        say(`Removed. Report: ${save(report, 'remove', args.report)}`)
        return 0
      } catch (error) {
        if (!(error instanceof RemoveBlocked)) throw error
        error.report.summary().forEach(say)
        say(error.message)
        say(`Report: ${save(error.report, 'remove-blocked', args.report)}`)
        return 2
      }
    }

    if (!args.bundle) throw new Error('--bundle <folder> is required')
    const source = await openBundle(
      args.bundle.startsWith('s3://') ? args.bundle : resolve(args.bundle),
    )

    if (args.verify) {
      const report = await verifyImport(db, source, {
        ...teams,
        ...(args.checkFiles ? { files: await openFiles() } : {}),
      })
      report.summary().forEach(say)
      say(
        report.findings.length === 0
          ? 'Verified: everything matches.'
          : 'Verification found differences.',
      )
      say(`Report: ${save(report, 'verify', args.report)}`)
      return report.findings.length === 0 ? 0 : 2
    }

    if (args.apply && !args.batch) throw new Error('--apply needs --batch <id>')
    try {
      const report = await runImport(db, source, {
        mode: args.apply ? 'apply' : 'dry-run',
        ...(args.batch ? { batchId: args.batch } : {}),
        ...teams,
        overrides: JIRA_STAGES,
        skipFields: JIRA_SKIP_FIELDS,
        ...(args.apply ? { files: await openFiles() } : {}),
        // Plain characters only: this output is also read through tools that garble others.
        log: (line) => say(`- ${line}`),
      })
      report.summary().forEach(say)
      say(args.apply ? `Imported as batch ${args.batch}.` : 'Dry run: nothing was written.')
      say(`Report: ${save(report, args.apply ? 'apply' : 'dry-run', args.report)}`)
      return report.notes['ok'] === false ? 2 : 0
    } catch (error) {
      if (!(error instanceof ImportBlocked)) throw error
      error.report.summary().forEach(say)
      say(error.message)
      say(`Report: ${save(error.report, 'blocked', args.report)}`)
      return 2
    }
  } finally {
    await db.close()
  }
}

main().then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    // The message only: a stack or a database error could carry row values.
    console.error(error instanceof Error ? error.message : 'The import failed.')
    process.exitCode = 1
  },
)

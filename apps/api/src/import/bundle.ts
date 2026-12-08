/**
 * Reads an import bundle (schema version 1) by path, without copying it anywhere. The format is
 * defined by the bundle's own README; docs/import-plan.md maps it to our model.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'

export interface BundleManifest {
  schemaVersion: string
  builtAt?: string
  projects: Record<string, Record<string, number>>
  skippedMarkedForDeletion?: string[]
  people?: number
  attachmentBytes?: number
  files: Record<string, string>
}

export interface BundleProject {
  key: string
  name: string
  workflow: {
    status: string
    category: 'todo' | 'doing' | 'done'
    order: number
    tickets: number
  }[]
  customFields: { name: string; type: string; options?: string[] }[]
  nextNumber: number
}

export interface BundlePerson {
  id: string
  displayName: string
  former?: boolean
  group?: string | null
}

export interface BundleTicket {
  key: string
  project: string
  number: number
  type: string
  summary: string
  status: string
  statusCategory?: string
  statusInJira?: string | null
  priority?: string | null
  resolution?: string | null
  assigneeId?: string | null
  reporterId?: string | null
  creatorId?: string | null
  org?: string | null
  created: string
  updated?: string | null
  resolved?: string | null
  due?: string | null
  parent?: string | null
  parentNotImported?: string | null
  labels?: string[]
  formerKeys?: string[]
  watchers?: number | null
  descriptionWiki?: string | null
  customFields?: Record<string, unknown>
  links?: { relation: string; key: string }[]
  external?: {
    userback?: {
      id: string | number
      url?: string | null
      matchedBy?: string | null
      status?: string | null
      present?: boolean | null
    } | null
  }
  expected?: { comments?: number; attachments?: number }
}

export interface BundleComment {
  id: string
  ticketKey: string
  authorId?: string | null
  created: string
  bodyWiki?: string | null
  editedById?: string | null
  edited?: string | null
  restored?: boolean
  restoredAt?: string | null
}

export interface BundleHistory {
  id: string
  ticketKey: string
  authorId?: string | null
  at: string
  changes: { field: string; from?: string | null; to?: string | null }[]
}

export interface BundleWorklog {
  id: string
  ticketKey: string
  authorId?: string | null
  started: string
  seconds: number
  comment?: string | null
}

export interface BundleAttachment {
  id: string | number
  ticketKey: string
  name: string
  mime?: string | null
  bytes: number
  authorId?: string | null
  created: string
  isImage?: boolean
  file?: string
}

/** Where a bundle's bytes come from: a folder today, S3 on the server later. */
export interface BundleSource {
  /** A short name for reports. Never a full path with personal folders in it. */
  readonly label: string
  text(name: string): Promise<string>
  lines(name: string): AsyncIterable<string>
  sha256(name: string): Promise<string>
  /** Size of an attachment's bytes, or null when the file is missing. */
  fileSize(file: string): Promise<number | null>
  fileBytes(file: string): Promise<Buffer | null>
  /** Where an attachment sits in cloud storage, when the bundle is there: it can be copied in place. */
  location?(file: string): { bucket: string; key: string }
}

/**
 * An attachment's place in the bundle. The bundle names it from its own root (`files/<id>`);
 * a bare ID is taken to be inside `files/`.
 */
function inFiles(file: string): string {
  const clean = file.replace(/\\/g, '/').replace(/^\.?\//, '')
  return clean.startsWith('files/') ? clean : join('files', clean)
}

export function folderBundle(dir: string): BundleSource {
  const path = (name: string) => {
    if (name.includes('..') || /^[\\/]/.test(name)) throw new Error('bad bundle path')
    return join(dir, name)
  }
  return {
    label: 'folder',
    text: (name) => readFile(path(name), 'utf8'),
    async *lines(name) {
      const rl = createInterface({
        input: createReadStream(path(name), 'utf8'),
        crlfDelay: Infinity,
      })
      for await (const line of rl) if (line.trim()) yield line
    },
    sha256(name) {
      return new Promise((resolve, reject) => {
        const hash = createHash('sha256')
        createReadStream(path(name))
          .on('data', (chunk) => hash.update(chunk))
          .on('end', () => resolve(hash.digest('hex')))
          .on('error', reject)
      })
    },
    async fileSize(file) {
      try {
        return (await stat(path(inFiles(file)))).size
      } catch {
        return null
      }
    },
    async fileBytes(file) {
      try {
        return await readFile(path(inFiles(file)))
      } catch {
        return null
      }
    },
  }
}

/**
 * A bundle uploaded to a private S3 folder (docs/import-plan.md, section 6.6): how the import
 * reaches the server. Nothing is downloaded to disk; files are read as streams.
 */
export async function s3Bundle(bucket: string, prefix: string): Promise<BundleSource> {
  const { S3Client, GetObjectCommand, HeadObjectCommand } = await import('@aws-sdk/client-s3')
  const client = new S3Client({})
  const root = prefix.replace(/^\/+|\/+$/g, '')
  const keyOf = (name: string) => {
    if (name.includes('..') || /^[\\/]/.test(name)) throw new Error('bad bundle path')
    return `${root}/${name.replace(/\\/g, '/')}`
  }
  const body = async (name: string) => {
    const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: keyOf(name) }))
    if (!out.Body) throw new Error(`${name} is empty`)
    return out.Body
  }
  return {
    label: 's3',
    text: async (name) => (await body(name)).transformToString('utf8'),
    async *lines(name) {
      const rl = createInterface({ input: (await body(name)) as Readable, crlfDelay: Infinity })
      for await (const line of rl) if (line.trim()) yield line
    },
    async sha256(name) {
      const hash = createHash('sha256')
      for await (const chunk of (await body(name)) as Readable) hash.update(chunk as Buffer)
      return hash.digest('hex')
    },
    async fileSize(file) {
      try {
        const out = await client.send(
          new HeadObjectCommand({ Bucket: bucket, Key: keyOf(inFiles(file).replace(/\\/g, '/')) }),
        )
        return out.ContentLength ?? null
      } catch {
        return null
      }
    },
    async fileBytes(file) {
      try {
        return Buffer.from(await (await body(inFiles(file))).transformToByteArray())
      } catch {
        return null
      }
    },
    location: (file) => ({ bucket, key: keyOf(inFiles(file)) }),
  }
}

/** A bundle named on the command line: a folder, or `s3://bucket/folder`. */
export async function openBundle(where: string): Promise<BundleSource> {
  const s3 = /^s3:\/\/([^/]+)\/(.+)$/.exec(where)
  return s3 ? s3Bundle(s3[1]!, s3[2]!) : folderBundle(where)
}

/** One parsed record per line. A line that is not JSON stops the import: the bundle is broken. */
export async function* records<T>(source: BundleSource, name: string): AsyncIterable<T> {
  let n = 0
  for await (const line of source.lines(name)) {
    n += 1
    try {
      yield JSON.parse(line) as T
    } catch {
      // The line itself is never put in the message: it is ticket content.
      throw new Error(`${name}: line ${n} is not valid JSON`)
    }
  }
}

export async function readJson<T>(source: BundleSource, name: string): Promise<T> {
  try {
    return JSON.parse(await source.text(name)) as T
  } catch {
    throw new Error(`${name} is missing or is not valid JSON`)
  }
}

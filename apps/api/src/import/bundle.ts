/**
 * Reads an import bundle (schema version 1) by path, without copying it anywhere. The format is
 * defined by the bundle's own README; docs/import-plan.md maps it to our model.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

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

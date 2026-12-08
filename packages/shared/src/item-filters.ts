/**
 * Filters for the Items list (specs/items-list.md, DRAFT). The same parsing and the same
 * filtering run in the browser (the address bar holds the state) and in the API, so a view can
 * be bookmarked, shared and tested from its query string alone.
 */
import { localDay } from './metrics.js'
import {
  emptyCounts,
  PRIORITIES,
  STAGE_TYPES,
  type FieldType,
  type PriorityName,
  type StageType,
  type TypeCounts,
} from './core.js'
import { FRESH_DAYS } from './commitments.js'

export const ITEM_SORTS = [
  'created',
  'updated',
  'due',
  'key',
  'title',
  'priority',
  'owner',
  'team',
] as const
export type ItemSort = (typeof ITEM_SORTS)[number]

export const ITEMS_PAGE_SIZE = 50
/** Columns of the Items list that can be shown or hidden. Key and title are always there. */
export const LIST_COLUMNS = [
  'team',
  'stage',
  'owner',
  'priority',
  'due',
  'updated',
  'project',
  'labels',
  'estimate',
] as const
export type ListColumn = (typeof LIST_COLUMNS)[number]
export const DEFAULT_LIST_COLUMNS: readonly string[] = [
  'team',
  'stage',
  'owner',
  'priority',
  'due',
  'updated',
]
/** In the owner and project filters, this value means "has none". */
export const FILTER_NONE = 'none'
/** A pasted list of keys is cut to this many. */
export const MAX_FILTER_IDS = 500

export interface ItemFilters {
  /** Free text, matched by the API against key, title and description. */
  q: string
  team: string[]
  stage: StageType[]
  owner: string[]
  priority: PriorityName[]
  project: string[]
  label: string[]
  due: '' | 'overdue' | 'week' | 'none'
  dueFrom: string
  dueTo: string
  createdFrom: string
  createdTo: string
  /** Finished between these days: when the item entered its Done stage. Cancelled never counts. */
  doneFrom: string
  doneTo: string
  files: '' | 'yes' | 'no'
  comments: '' | 'yes' | 'no'
  waiting: '' | 'me' | 'any'
  stale: boolean
  /** Item keys pasted as a list. */
  ids: string[]
  /** Stage names, lower case: one team's "Sourcing", not the whole "doing" type. */
  status: string[]
  /** Kinds of item: task, bug, story, epic and so on. */
  kind: string[]
  /**
   * Team and library fields, by field key. Pick and person fields take any of the values; number
   * and date fields take [from, to] with either end empty; text and link fields take one piece
   * of text to look for.
   */
  cf: Record<string, string[]>
  /**
   * The columns shown after key and title, in order: built-in names or `cf.<field key>`.
   * Empty means the default set. Not a filter.
   */
  cols: string[]
  /** Tighter rows. Not a filter. */
  dense: boolean
  sort: ItemSort
  dir: 'asc' | 'desc'
  page: number
}

export function emptyItemFilters(): ItemFilters {
  return {
    q: '',
    team: [],
    stage: [],
    owner: [],
    priority: [],
    project: [],
    label: [],
    due: '',
    dueFrom: '',
    dueTo: '',
    createdFrom: '',
    createdTo: '',
    doneFrom: '',
    doneTo: '',
    files: '',
    comments: '',
    waiting: '',
    stale: false,
    ids: [],
    status: [],
    kind: [],
    cf: {},
    cols: [],
    dense: false,
    sort: 'created',
    dir: 'desc',
    page: 1,
  }
}

const LIST_KEYS = ['team', 'stage', 'owner', 'priority', 'project', 'label', 'ids'] as const
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const CF_PARAM = /^cf\.([a-z][a-z0-9_]{0,39})$/
/** Field values may hold commas, so each one is escaped before they are joined with commas. */
const cfJoin = (values: readonly string[]) => values.map(encodeURIComponent).join(',')
const cfSplit = (value: unknown): string[] => {
  if (typeof value !== 'string') return []
  try {
    return value.split(',').map(decodeURIComponent)
  } catch {
    return []
  }
}

const list = (value: unknown): string[] =>
  typeof value === 'string'
    ? [
        ...new Set(
          value
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean),
        ),
      ]
    : []
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback
const date = (value: unknown): string =>
  typeof value === 'string' && ISO_DATE.test(value) ? value : ''

/** Reads filters from a query string or a parsed query. Unknown or bad values are dropped. */
export function parseItemFilters(query: string | Record<string, unknown>): ItemFilters {
  const raw: Record<string, unknown> =
    typeof query === 'string'
      ? Object.fromEntries(new URLSearchParams(query.replace(/^\?/, '')))
      : query
  const page = Number(raw['page'])
  const cf: Record<string, string[]> = {}
  for (const name of Object.keys(raw).sort()) {
    const key = CF_PARAM.exec(name)?.[1]
    const values = cfSplit(raw[name]).map((v) => v.trim().slice(0, 200))
    if (key && values.some(Boolean)) cf[key] = values.slice(0, 50)
  }
  return {
    q: typeof raw['q'] === 'string' ? raw['q'].trim().slice(0, 200) : '',
    team: list(raw['team']),
    stage: list(raw['stage']).filter((s): s is StageType =>
      (STAGE_TYPES as readonly string[]).includes(s),
    ),
    owner: list(raw['owner']),
    priority: list(raw['priority']).filter((p): p is PriorityName =>
      (PRIORITIES as readonly string[]).includes(p),
    ),
    project: list(raw['project']),
    label: list(raw['label']).map((l) => l.toLowerCase()),
    due: oneOf(raw['due'], ['', 'overdue', 'week', 'none'] as const, ''),
    dueFrom: date(raw['dueFrom']),
    dueTo: date(raw['dueTo']),
    createdFrom: date(raw['createdFrom']),
    createdTo: date(raw['createdTo']),
    doneFrom: date(raw['doneFrom']),
    doneTo: date(raw['doneTo']),
    files: oneOf(raw['files'], ['', 'yes', 'no'] as const, ''),
    comments: oneOf(raw['comments'], ['', 'yes', 'no'] as const, ''),
    waiting: oneOf(raw['waiting'], ['', 'me', 'any'] as const, ''),
    stale: raw['stale'] === '1' || raw['stale'] === 'true',
    ids: list(raw['ids'])
      .map((k) => k.toUpperCase())
      .slice(0, MAX_FILTER_IDS),
    status: [...new Set(cfSplit(raw['status']).map((s) => s.trim().toLowerCase().slice(0, 60)))]
      .filter(Boolean)
      .slice(0, 30),
    kind: list(raw['kind'])
      .map((k) => k.toLowerCase())
      .slice(0, 12),
    cf,
    cols: list(raw['cols'])
      .filter((c) => (LIST_COLUMNS as readonly string[]).includes(c) || CF_PARAM.test(c))
      .slice(0, 20),
    dense: raw['dense'] === '1',
    sort: oneOf(raw['sort'], ITEM_SORTS, 'created'),
    dir: oneOf(raw['dir'], ['asc', 'desc'] as const, 'desc'),
    page: Number.isInteger(page) && page > 0 ? page : 1,
  }
}

/** The query string for a set of filters: defaults are left out, the order is fixed. */
export function itemFiltersToQuery(filters: ItemFilters): string {
  const base = emptyItemFilters()
  const out = new URLSearchParams()
  if (filters.q) out.set('q', filters.q)
  for (const key of LIST_KEYS) {
    if (filters[key].length > 0) out.set(key, filters[key].join(','))
  }
  for (const key of [
    'due',
    'dueFrom',
    'dueTo',
    'createdFrom',
    'createdTo',
    'doneFrom',
    'doneTo',
    'files',
    'comments',
    'waiting',
  ] as const) {
    if (filters[key]) out.set(key, filters[key])
  }
  if (filters.stale) out.set('stale', '1')
  if (filters.status.length > 0) out.set('status', cfJoin(filters.status))
  if (filters.kind.length > 0) out.set('kind', filters.kind.join(','))
  for (const key of Object.keys(filters.cf).sort()) {
    const values = filters.cf[key] ?? []
    if (values.some(Boolean)) out.set(`cf.${key}`, cfJoin(values))
  }
  if (filters.cols.length > 0) out.set('cols', filters.cols.join(','))
  if (filters.dense) out.set('dense', '1')
  if (filters.sort !== base.sort) out.set('sort', filters.sort)
  if (filters.dir !== base.dir) out.set('dir', filters.dir)
  if (filters.page > 1) out.set('page', String(filters.page))
  return out.toString()
}

/** The columns to show after key and title. */
export function columnsOf(filters: Pick<ItemFilters, 'cols'>): readonly string[] {
  return filters.cols.length > 0 ? filters.cols : DEFAULT_LIST_COLUMNS
}

/** How many filters are on (sort and page are not filters). */
export function activeFilterCount(filters: ItemFilters): number {
  const base = emptyItemFilters()
  let n = 0
  for (const key of Object.keys(base) as (keyof ItemFilters)[]) {
    if (key === 'sort' || key === 'dir' || key === 'page' || key === 'cols' || key === 'dense')
      continue
    const value = filters[key]
    if (key === 'cf') {
      n += Object.values(filters.cf).filter((v) => v.some(Boolean)).length
      continue
    }
    if (Array.isArray(value) ? value.length > 0 : value !== base[key]) n++
  }
  return n
}

/** The facts about one item that filtering and sorting need. */
export interface FilterRow {
  readonly id: string
  readonly key: string
  readonly title: string
  readonly teamId: string
  readonly stageType: StageType
  readonly ownerId: string | null
  readonly priority: PriorityName
  readonly projectId: string | null
  readonly labels: readonly string[]
  readonly dueOn: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly comments: number
  readonly files: number
  readonly waitingOn: string | null
  readonly confirmedAt: string | null
  /** Field values by field key. */
  readonly fields?: Readonly<Record<string, unknown>>
  /** The name of the item's stage, and its kind, where the caller has them. */
  readonly status?: string
  readonly kind?: string
  /** When the item was finished (entered a completed Done stage), or null while it is not. */
  readonly doneAt?: string | null
}

export interface FilterContext {
  /** Today's date (ISO) and the current time, from the server's clock. */
  readonly today: string
  readonly now: number
  /** The reader, for "waiting on me". */
  readonly me: string
  /** Names for sorting by owner or team. */
  readonly nameOf?: (kind: 'owner' | 'team', id: string) => string
  /** The type of each field that may be filtered on; a filter on any other key matches nothing. */
  readonly fieldTypes?: Readonly<Record<string, FieldType>>
}

export type Facet = 'team' | 'owner' | 'priority' | 'project' | 'label'

export interface FilterResult {
  /** Every matching id, in sort order. */
  readonly ids: string[]
  readonly total: number
  /** Matches per stage type, ignoring the stage filter, so the strip can offer the others. */
  readonly strip: TypeCounts
  /** Matches per option of each filter, ignoring that filter's own choice. */
  readonly facets: Record<Facet, Record<string, number>>
  /** The same counts for each pick and person field, by field key. */
  readonly fieldFacets: Record<string, Record<string, number>>
  /** Pasted keys that match no item the reader can see. */
  readonly missingIds: string[]
}

/**
 * The calendar day of a moment in the organisation's time zone. Filters and charts both use
 * this, so a day means the same in each.
 */
export function orgDay(iso: string): string {
  const known = ORG_DAYS.get(iso)
  if (known !== undefined) return known
  const at = Date.parse(iso)
  const day = Number.isNaN(at) ? iso.slice(0, 10) : localDay(at)
  // Working a day out is slow enough to notice over thousands of items; remember the answers.
  if (ORG_DAYS.size >= 100_000) ORG_DAYS.clear()
  ORG_DAYS.set(iso, day)
  return day
}
const ORG_DAYS = new Map<string, string>()

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const isEmpty = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0)

/** Does one field value pass one field filter? */
export function fieldMatches(
  type: FieldType | undefined,
  value: unknown,
  wanted: readonly string[],
): boolean {
  if (!wanted.some(Boolean)) return true
  switch (type) {
    case undefined:
      return false
    case 'pick_one':
    case 'person':
      return wanted.includes(isEmpty(value) ? FILTER_NONE : String(value))
    case 'pick_many': {
      const have = Array.isArray(value) ? value.map(String) : []
      return wanted.some((w) => (w === FILTER_NONE ? have.length === 0 : have.includes(w)))
    }
    case 'number': {
      if (typeof value !== 'number') return false
      const [from = '', to = ''] = wanted
      return (from === '' || value >= Number(from)) && (to === '' || value <= Number(to))
    }
    case 'date': {
      if (typeof value !== 'string' || value === '') return false
      const [from = '', to = ''] = wanted
      return (from === '' || value >= from) && (to === '' || value <= to)
    }
    default:
      return (
        typeof value === 'string' && value.toLowerCase().includes((wanted[0] ?? '').toLowerCase())
      )
  }
}

const COUNTED_TYPES: readonly FieldType[] = ['pick_one', 'pick_many', 'person']

const keyParts = (key: string): [string, number] => {
  const at = key.lastIndexOf('-')
  return [key.slice(0, at), Number(key.slice(at + 1)) || 0]
}

export function applyItemFilters(
  rows: readonly FilterRow[],
  filters: ItemFilters,
  ctx: FilterContext,
): FilterResult {
  const has = (list: readonly string[], value: string | null) =>
    list.length === 0 || list.includes(value ?? FILTER_NONE)
  const idSet = new Set(filters.ids)
  const weekEnd = addDays(ctx.today, 7)
  const staleBefore = ctx.now - FRESH_DAYS * 86_400_000
  const open = (r: FilterRow) => r.stageType !== 'done'

  const types = ctx.fieldTypes ?? {}
  const tests: Record<string, (r: FilterRow) => boolean> = {
    team: (r) => has(filters.team, r.teamId),
    owner: (r) => has(filters.owner, r.ownerId),
    priority: (r) => has(filters.priority, r.priority),
    project: (r) => has(filters.project, r.projectId),
    label: (r) => filters.label.length === 0 || filters.label.some((l) => r.labels.includes(l)),
    stage: (r) => filters.stage.length === 0 || filters.stage.includes(r.stageType),
    rest: (r) => {
      if (idSet.size > 0 && !idSet.has(r.key.toUpperCase())) return false
      if (filters.status.length > 0 && !filters.status.includes((r.status ?? '').toLowerCase()))
        return false
      if (filters.kind.length > 0 && !filters.kind.includes((r.kind ?? '').toLowerCase()))
        return false
      if (filters.due === 'overdue' && !(open(r) && r.dueOn !== null && r.dueOn < ctx.today))
        return false
      if (
        filters.due === 'week' &&
        !(open(r) && r.dueOn !== null && r.dueOn >= ctx.today && r.dueOn <= weekEnd)
      )
        return false
      if (filters.due === 'none' && r.dueOn !== null) return false
      if (filters.dueFrom && !(r.dueOn !== null && r.dueOn >= filters.dueFrom)) return false
      if (filters.dueTo && !(r.dueOn !== null && r.dueOn <= filters.dueTo)) return false
      if (filters.createdFrom || filters.createdTo) {
        const created = orgDay(r.createdAt)
        if (filters.createdFrom && created < filters.createdFrom) return false
        if (filters.createdTo && created > filters.createdTo) return false
      }
      if (filters.doneFrom || filters.doneTo) {
        if (!r.doneAt) return false
        const done = orgDay(r.doneAt)
        if (filters.doneFrom && done < filters.doneFrom) return false
        if (filters.doneTo && done > filters.doneTo) return false
      }
      if (filters.files && r.files > 0 !== (filters.files === 'yes')) return false
      if (filters.comments && r.comments > 0 !== (filters.comments === 'yes')) return false
      if (filters.waiting === 'me' && !(open(r) && r.waitingOn === ctx.me)) return false
      if (filters.waiting === 'any' && !(open(r) && r.waitingOn !== null)) return false
      if (filters.stale) {
        const active = r.stageType === 'doing' || r.stageType === 'review'
        const at = r.confirmedAt === null ? Number.NaN : Date.parse(r.confirmedAt)
        if (!active || at > staleBefore) return false
      }
      return true
    },
  }
  // Each field filter is a test of its own, so its options are counted with the others applied.
  for (const key of Object.keys(filters.cf)) {
    const wanted = filters.cf[key] ?? []
    tests[`cf.${key}`] = (r) => fieldMatches(types[key], r.fields?.[key], wanted)
  }
  const counted = Object.keys(types).filter((k) => COUNTED_TYPES.includes(types[k] as FieldType))
  const fieldFacets: Record<string, Record<string, number>> = {}
  for (const key of counted) fieldFacets[key] = {}
  const names = Object.keys(tests)
  const strip = emptyCounts()
  const facets: Record<Facet, Record<string, number>> = {
    team: {},
    owner: {},
    priority: {},
    project: {},
    label: {},
  }
  const bump = (bag: Record<string, number>, value: string) => {
    bag[value] = (bag[value] ?? 0) + 1
  }
  const matched: FilterRow[] = []
  for (const row of rows) {
    const failed = names.filter((n) => !tests[n]?.(row))
    if (failed.length === 0) matched.push(row)
    // A row counts towards a filter's options when that filter is the only one it fails.
    const onlyFails = (n: string) => failed.every((f) => f === n)
    if (onlyFails('stage')) strip[row.stageType] += 1
    if (onlyFails('team')) bump(facets.team, row.teamId)
    if (onlyFails('owner')) bump(facets.owner, row.ownerId ?? FILTER_NONE)
    if (onlyFails('priority')) bump(facets.priority, row.priority)
    if (onlyFails('project')) bump(facets.project, row.projectId ?? FILTER_NONE)
    if (onlyFails('label')) for (const l of row.labels) bump(facets.label, l)
    for (const key of counted) {
      if (!onlyFails(`cf.${key}`)) continue
      const bag = fieldFacets[key] ?? {}
      const value = row.fields?.[key]
      if (Array.isArray(value)) for (const v of value) bump(bag, String(v))
      else if (!isEmpty(value)) bump(bag, String(value))
    }
  }

  const name = ctx.nameOf ?? ((_kind: 'owner' | 'team', id: string) => id)
  const value = (r: FilterRow): string | number => {
    switch (filters.sort) {
      case 'created':
        return r.createdAt
      case 'updated':
        return r.updatedAt
      case 'due':
        // Items with no date go last whichever way the list is sorted.
        return r.dueOn ?? (filters.dir === 'asc' ? '9999' : '0000')
      case 'title':
        return r.title.toLowerCase()
      case 'priority':
        return PRIORITIES.indexOf(r.priority)
      case 'owner':
        return r.ownerId ? name('owner', r.ownerId).toLowerCase() : '￿'
      case 'team':
        return name('team', r.teamId).toLowerCase()
      case 'key':
        return keyParts(r.key)[0]
    }
  }
  const dir = filters.dir === 'asc' ? 1 : -1
  matched.sort((a, b) => {
    const [x, y] = [value(a), value(b)]
    if (x < y) return -dir
    if (x > y) return dir
    // Ties, and the number part of a key, fall back to the key so the order is stable.
    const [ka, kb] = [keyParts(a.key), keyParts(b.key)]
    if (ka[0] !== kb[0]) return ka[0] < kb[0] ? -1 : 1
    return filters.sort === 'key' ? (ka[1] - kb[1]) * dir : ka[1] - kb[1]
  })

  const known = new Set(rows.map((r) => r.key.toUpperCase()))
  return {
    ids: matched.map((r) => r.id),
    total: matched.length,
    strip,
    facets,
    fieldFacets,
    missingIds: filters.ids.filter((k) => !known.has(k)),
  }
}

/**
 * Dashboards people build (docs/dashboards-plan.md): the counting behind every widget.
 *
 * A widget counts the items a saved view matches, by one field or by two. The same module turns
 * a slice, bar or cell back into the Items list filter that shows exactly those items, so a
 * number on a dashboard and the list it opens can never disagree.
 */
import {
  FILTER_NONE,
  itemFiltersToQuery,
  orgDay,
  parseItemFilters,
  type FilterRow,
} from './item-filters.js'

export const WIDGET_KINDS = [
  'number',
  'breakdown',
  'pivot',
  'list',
  'created_done',
  'trend',
] as const
export type WidgetKind = (typeof WIDGET_KINDS)[number]

/** Built-in things to count by. A team or library field is `cf.<field key>`. */
export const DASH_DIMENSIONS = [
  'team',
  'status',
  'stageType',
  'owner',
  'priority',
  'kind',
  'label',
  'project',
] as const
export type BuiltInDimension = (typeof DASH_DIMENSIONS)[number]
export type DashDimension = BuiltInDimension | `cf.${string}`

export const DIMENSION_LABEL: Record<BuiltInDimension, string> = {
  team: 'Team',
  status: 'Stage',
  stageType: 'Stage type',
  owner: 'Owner',
  priority: 'Priority',
  kind: 'Kind',
  label: 'Label',
  project: 'Project',
}

export const DASH_LIMITS = {
  perPerson: 20,
  widgets: 12,
  name: 60,
  title: 60,
  breakdown: 12,
  pivotRows: 30,
  pivotCols: 12,
  listRows: 50,
  /** Lines on a trend chart; the rest are gathered under OTHER. */
  series: 6,
  /** Weeks or months on a chart. */
  periods: 120,
} as const

/** The bucket for items with no value, and the one that gathers what does not fit. */
export const NO_VALUE = FILTER_NONE
export const OTHER = '__other__'

const CF_KEY = /^cf\.([a-z][a-z0-9_]{0,39})$/

export function isDashDimension(value: unknown): value is DashDimension {
  return (
    typeof value === 'string' &&
    ((DASH_DIMENSIONS as readonly string[]).includes(value) || CF_KEY.test(value))
  )
}

/** A row's values for a dimension. Labels and pick-many fields give several; nothing gives none. */
export function valuesOf(row: FilterRow, dim: DashDimension): string[] {
  const one = (value: string | null | undefined) => [value ? value : NO_VALUE]
  switch (dim) {
    case 'team':
      return one(row.teamId)
    case 'status':
      return one(row.status)
    case 'stageType':
      return one(row.stageType)
    case 'owner':
      return one(row.ownerId)
    case 'priority':
      return one(row.priority)
    case 'kind':
      return one(row.kind)
    case 'project':
      return one(row.projectId)
    case 'label':
      return row.labels.length > 0 ? [...row.labels] : [NO_VALUE]
    default: {
      const value = row.fields?.[dim.slice(3)]
      if (Array.isArray(value)) {
        const list = value.map(String).filter(Boolean)
        return list.length > 0 ? list : [NO_VALUE]
      }
      return one(value === null || value === undefined ? '' : String(value))
    }
  }
}

export interface Bucket {
  readonly value: string
  readonly count: number
}

/** Fixed orders that read better than "biggest first". */
const ORDER: Partial<Record<string, readonly string[]>> = {
  stageType: ['waiting', 'doing', 'review', 'done'],
  priority: ['urgent', 'high', 'medium', 'low', 'none'],
}

function ordered(dim: DashDimension, counts: Map<string, number>): Bucket[] {
  const fixed = ORDER[dim]
  const all = [...counts].map(([value, count]) => ({ value, count }))
  if (fixed)
    return all.sort((a, b) => {
      const ia = fixed.indexOf(a.value)
      const ib = fixed.indexOf(b.value)
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.value.localeCompare(b.value)
    })
  // Biggest first; "no value" always last, so it never pushes a real value out of sight.
  return all.sort(
    (a, b) =>
      Number(a.value === NO_VALUE) - Number(b.value === NO_VALUE) ||
      b.count - a.count ||
      a.value.localeCompare(b.value),
  )
}

/** The first `max` buckets, with the rest gathered under OTHER. */
function capped(buckets: Bucket[], max: number): Bucket[] {
  if (buckets.length <= max) return buckets
  const kept = buckets.slice(0, max - 1)
  const rest = buckets.slice(max - 1).reduce((sum, b) => sum + b.count, 0)
  return [...kept, { value: OTHER, count: rest }]
}

/** Items counted by one field. An item with several labels counts once under each. */
export function countBy(
  rows: readonly FilterRow[],
  dim: DashDimension,
  max: number = DASH_LIMITS.breakdown,
): Bucket[] {
  const counts = new Map<string, number>()
  for (const row of rows)
    for (const value of valuesOf(row, dim)) counts.set(value, (counts.get(value) ?? 0) + 1)
  return capped(ordered(dim, counts), max)
}

export interface PivotResult {
  readonly rows: readonly {
    readonly value: string
    readonly cells: number[]
    readonly total: number
  }[]
  readonly cols: readonly { readonly value: string; readonly total: number }[]
  /** Items counted: an item with several values on a side is counted once here. */
  readonly total: number
}

/** Items counted by two fields, with totals. Sides that do not fit are gathered under OTHER. */
export function pivot(
  rows: readonly FilterRow[],
  rowDim: DashDimension,
  colDim: DashDimension,
): PivotResult {
  const rowKeys = countBy(rows, rowDim, DASH_LIMITS.pivotRows).map((b) => b.value)
  const colKeys = countBy(rows, colDim, DASH_LIMITS.pivotCols).map((b) => b.value)
  const rowAt = new Map(rowKeys.map((k, i) => [k, i]))
  const colAt = new Map(colKeys.map((k, i) => [k, i]))
  const cells = rowKeys.map(() => colKeys.map(() => 0))
  const place = (at: Map<string, number>, value: string) => at.get(value) ?? at.get(OTHER)
  for (const row of rows)
    for (const r of valuesOf(row, rowDim))
      for (const c of valuesOf(row, colDim)) {
        const i = place(rowAt, r)
        const j = place(colAt, c)
        if (i !== undefined && j !== undefined) cells[i]![j]! += 1
      }
  return {
    rows: rowKeys.map((value, i) => ({
      value,
      cells: cells[i]!,
      total: cells[i]!.reduce((a, b) => a + b, 0),
    })),
    cols: colKeys.map((value, j) => ({
      value,
      total: cells.reduce((sum, line) => sum + line[j]!, 0),
    })),
    total: rows.length,
  }
}

/**
 * The Items list filter for one slice, bar or cell: the widget's own view with each picked value
 * added. Null for the OTHER bucket, which is not one value and so has no list of its own.
 */
export function drillQuery(
  baseQuery: string,
  picks: readonly { dim: DashDimension; value: string }[],
): string | null {
  const filters = parseItemFilters(baseQuery)
  for (const { dim, value } of picks) {
    if (value === OTHER) return null
    switch (dim) {
      case 'team':
        filters.team = [value]
        break
      case 'owner':
        filters.owner = [value]
        break
      case 'project':
        filters.project = [value]
        break
      case 'priority':
        filters.priority = parseItemFilters({ priority: value }).priority
        break
      case 'stageType':
        filters.stage = parseItemFilters({ stage: value }).stage
        break
      case 'label':
        // The list has no "no label" filter; that bucket cannot be opened.
        if (value === NO_VALUE) return null
        filters.label = [value.toLowerCase()]
        break
      case 'status':
        if (value === NO_VALUE) return null
        filters.status = [value.toLowerCase()]
        break
      case 'kind':
        if (value === NO_VALUE) return null
        filters.kind = [value.toLowerCase()]
        break
      default:
        filters.cf = { ...filters.cf, [dim.slice(3)]: [value === NO_VALUE ? FILTER_NONE : value] }
    }
  }
  filters.page = 1
  return itemFiltersToQuery(filters)
}

/* ---------- Over time ---------- */

export const DASH_PERIODS = ['week', 'month'] as const
export type DashPeriod = (typeof DASH_PERIODS)[number]
/** The dates a trend can follow. */
export const DASH_DATES = ['created', 'done', 'due'] as const
export type DashDate = (typeof DASH_DATES)[number]
export const DATE_LABEL: Record<DashDate, string> = {
  created: 'Created',
  done: 'Finished',
  due: 'Due',
}

const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000)
const dayOf = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10)

/** The first day of the week (Monday) or month a day falls in. */
export function periodStart(day: string, period: DashPeriod): string {
  if (period === 'month') return `${day.slice(0, 7)}-01`
  const n = dayNumber(day)
  // 1 January 1970 was a Thursday, so day 4 was the first Monday.
  return dayOf(n - ((((n - 4) % 7) + 7) % 7))
}

function nextPeriod(start: string, period: DashPeriod, by = 1): string {
  if (period === 'week') return dayOf(dayNumber(start) + 7 * by)
  const year = Number(start.slice(0, 4))
  const month = Number(start.slice(5, 7)) - 1 + by
  const y = year + Math.floor(month / 12)
  const m = ((month % 12) + 12) % 12
  return `${y}-${String(m + 1).padStart(2, '0')}-01`
}

/** The last day of the period that starts on `start`. */
export function periodEnd(start: string, period: DashPeriod): string {
  return dayOf(dayNumber(nextPeriod(start, period)) - 1)
}

/** `span` periods in order, the last one holding `today` (or, when `ahead`, half of them after it). */
export function periodsFor(
  today: string,
  period: DashPeriod,
  span: number,
  ahead = false,
): string[] {
  const count = Math.max(1, Math.min(DASH_LIMITS.periods, Math.floor(span)))
  const current = periodStart(today, period)
  const first = nextPeriod(current, period, ahead ? -Math.floor(count / 2) : 1 - count)
  return Array.from({ length: count }, (_, i) => nextPeriod(first, period, i))
}

/** The day of an item's date, in the organisation's time zone, or null when it has none. */
export function dateOf(row: FilterRow, date: DashDate): string | null {
  if (date === 'created') return orgDay(row.createdAt)
  if (date === 'done') return row.doneAt ? orgDay(row.doneAt) : null
  return row.dueOn
}

/** Items created and items finished in each period. */
export function createdVsDone(
  rows: readonly FilterRow[],
  periods: readonly string[],
  period: DashPeriod,
): { key: string; created: number; done: number }[] {
  const at = new Map(periods.map((key, i) => [key, i]))
  const out = periods.map((key) => ({ key, created: 0, done: 0 }))
  for (const row of rows) {
    const c = at.get(periodStart(orgDay(row.createdAt), period))
    if (c !== undefined) out[c]!.created += 1
    if (row.doneAt) {
      const d = at.get(periodStart(orgDay(row.doneAt), period))
      if (d !== undefined) out[d]!.done += 1
    }
  }
  return out
}

/** Items per period by one date, as one line or as a line per value of a field. */
export function trend(
  rows: readonly FilterRow[],
  periods: readonly string[],
  period: DashPeriod,
  date: DashDate,
  by?: DashDimension,
): { value: string; counts: number[]; total: number }[] {
  const at = new Map(periods.map((key, i) => [key, i]))
  const inWindow = rows.filter((row) => {
    const day = dateOf(row, date)
    return day !== null && at.has(periodStart(day, period))
  })
  // The lines are the values with most items in the window; the rest share one line.
  const keys = by ? countBy(inWindow, by, DASH_LIMITS.series).map((b) => b.value) : ['']
  const lineOf = new Map(keys.map((k, i) => [k, i]))
  const series = keys.map((value) => ({ value, counts: periods.map(() => 0), total: 0 }))
  for (const row of inWindow) {
    const column = at.get(periodStart(dateOf(row, date)!, period))!
    for (const value of by ? valuesOf(row, by) : ['']) {
      const line = lineOf.get(value) ?? lineOf.get(OTHER)
      if (line === undefined) continue
      series[line]!.counts[column]! += 1
      series[line]!.total += 1
    }
  }
  return series
}

/** The Items list filter for the items of one period, on top of the widget's own view. */
export function periodQuery(
  baseQuery: string,
  date: DashDate,
  start: string,
  period: DashPeriod,
  pick?: { dim: DashDimension; value: string },
): string | null {
  const withPick = pick ? drillQuery(baseQuery, [pick]) : baseQuery
  if (withPick === null) return null
  const filters = parseItemFilters(withPick)
  const end = periodEnd(start, period)
  if (date === 'created') Object.assign(filters, { createdFrom: start, createdTo: end })
  else if (date === 'done') Object.assign(filters, { doneFrom: start, doneTo: end })
  else Object.assign(filters, { dueFrom: start, dueTo: end })
  filters.page = 1
  return itemFiltersToQuery(filters)
}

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
  parseItemFilters,
  type FilterRow,
} from './item-filters.js'

export const WIDGET_KINDS = ['number', 'breakdown', 'pivot', 'list'] as const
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

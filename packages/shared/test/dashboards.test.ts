import { describe, expect, it } from 'vitest'
import {
  applyItemFilters,
  countBy,
  drillQuery,
  isDashDimension,
  NO_VALUE,
  OTHER,
  parseItemFilters,
  pivot,
  type FilterRow,
} from '../src/index.js'

const row = (over: Partial<FilterRow> & { id: string }): FilterRow => ({
  key: `T-${over.id}`,
  title: 'x',
  teamId: 'T',
  stageType: 'doing',
  ownerId: null,
  priority: 'none',
  projectId: null,
  labels: [],
  dueOn: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  comments: 0,
  files: 0,
  waitingOn: null,
  confirmedAt: null,
  ...over,
})

const ROWS: FilterRow[] = [
  row({ id: '1', status: 'Sourcing', kind: 'task', ownerId: 'ann', fields: { sector: 'Rivers' } }),
  row({ id: '2', status: 'Sourcing', kind: 'bug', ownerId: 'ann', fields: { sector: 'Roads' } }),
  row({
    id: '3',
    status: 'Analysis',
    kind: 'task',
    ownerId: 'bob',
    fields: { sector: 'Rivers' },
    stageType: 'waiting',
  }),
  row({
    id: '4',
    status: 'Signed off',
    kind: 'task',
    fields: {},
    stageType: 'done',
    labels: ['a', 'b'],
  }),
]
const ctx = {
  today: '2026-01-10',
  now: Date.parse('2026-01-10T00:00:00Z'),
  me: 'ann',
  fieldTypes: { sector: 'pick_one' as const },
}
const matching = (query: string) => {
  const ids = new Set(applyItemFilters(ROWS, parseItemFilters(query), ctx).ids)
  return ROWS.filter((r) => ids.has(r.id)).map((r) => r.id)
}

describe('dashboard counting', () => {
  it('counts by one field, with no-value last and stage types in workflow order', () => {
    expect(countBy(ROWS, 'status')).toEqual([
      { value: 'Sourcing', count: 2 },
      { value: 'Analysis', count: 1 },
      { value: 'Signed off', count: 1 },
    ])
    expect(countBy(ROWS, 'owner')).toEqual([
      { value: 'ann', count: 2 },
      { value: 'bob', count: 1 },
      { value: NO_VALUE, count: 1 },
    ])
    expect(countBy(ROWS, 'stageType').map((b) => b.value)).toEqual(['waiting', 'doing', 'done'])
    expect(countBy(ROWS, 'cf.sector')).toEqual([
      { value: 'Rivers', count: 2 },
      { value: 'Roads', count: 1 },
      { value: NO_VALUE, count: 1 },
    ])
    // An item with two labels counts under each.
    expect(countBy(ROWS, 'label')).toEqual([
      { value: 'a', count: 1 },
      { value: 'b', count: 1 },
      { value: NO_VALUE, count: 3 },
    ])
  })

  it('gathers what does not fit under Other', () => {
    expect(countBy(ROWS, 'status', 2)).toEqual([
      { value: 'Sourcing', count: 2 },
      { value: OTHER, count: 2 },
    ])
  })

  it('counts by two fields with totals that add up', () => {
    const p = pivot(ROWS, 'status', 'cf.sector')
    expect(p.cols.map((c) => c.value)).toEqual(['Rivers', 'Roads', NO_VALUE])
    expect(p.rows).toEqual([
      { value: 'Sourcing', cells: [1, 1, 0], total: 2 },
      { value: 'Analysis', cells: [1, 0, 0], total: 1 },
      { value: 'Signed off', cells: [0, 0, 1], total: 1 },
    ])
    expect(p.cols.map((c) => c.total)).toEqual([2, 1, 1])
    expect(p.total).toBe(4)
  })

  it('opens exactly the items behind a slice or a cell', () => {
    expect(matching(drillQuery('', [{ dim: 'status', value: 'Sourcing' }])!)).toEqual(['1', '2'])
    expect(matching(drillQuery('', [{ dim: 'kind', value: 'bug' }])!)).toEqual(['2'])
    expect(matching(drillQuery('', [{ dim: 'owner', value: NO_VALUE }])!)).toEqual(['4'])
    expect(
      matching(
        drillQuery('', [
          { dim: 'status', value: 'Sourcing' },
          { dim: 'cf.sector', value: 'Roads' },
        ])!,
      ),
    ).toEqual(['2'])
    expect(matching(drillQuery('', [{ dim: 'cf.sector', value: NO_VALUE }])!)).toEqual(['4'])
    // The widget's own view stays on: a slice narrows it, never widens it.
    expect(matching(drillQuery('owner=ann', [{ dim: 'cf.sector', value: 'Rivers' }])!)).toEqual([
      '1',
    ])
    expect(drillQuery('', [{ dim: 'status', value: OTHER }])).toBeNull()
  })

  it('keeps stage and kind filters in the address', () => {
    const filters = parseItemFilters('status=Signed%20off,Hold&kind=Bug')
    expect(filters.status).toEqual(['signed off', 'hold'])
    expect(filters.kind).toEqual(['bug'])
    expect(matching('status=signed%20off')).toEqual(['4'])
  })

  it('knows what can be counted by', () => {
    expect(isDashDimension('status')).toBe(true)
    expect(isDashDimension('cf.sector')).toBe(true)
    expect(isDashDimension('cf.Bad Key')).toBe(false)
    expect(isDashDimension('password')).toBe(false)
  })
})

import {
  createdVsDone,
  orgDay,
  periodEnd,
  periodQuery,
  periodsFor,
  periodStart,
  trend,
} from '../src/index.js'

describe('dashboards over time', () => {
  const at = (id: string, created: string, done: string | null, extra: Partial<FilterRow> = {}) =>
    row({ id, createdAt: created, doneAt: done, ...extra })
  const TIMED: FilterRow[] = [
    at('1', '2026-11-30T10:00:00Z', '2026-12-02T10:00:00Z', { kind: 'task' }),
    at('2', '2026-12-01T10:00:00Z', null, { kind: 'bug' }),
    at('3', '2026-12-08T10:00:00Z', '2026-12-09T10:00:00Z', { kind: 'task' }),
    // 20:00 UTC on Sunday is already Monday in India: it belongs to the next week.
    at('4', '2026-12-06T20:00:00Z', null, { kind: 'task' }),
  ]

  it('puts a moment on its day in India, and a day in its week or month', () => {
    expect(orgDay('2026-12-06T20:00:00Z')).toBe('2026-12-07')
    expect(orgDay('2026-12-06T10:00:00Z')).toBe('2026-12-06')
    // 7 December 2026 is a Monday.
    expect(periodStart('2026-12-07', 'week')).toBe('2026-12-07')
    expect(periodStart('2026-12-13', 'week')).toBe('2026-12-07')
    expect(periodStart('2026-12-06', 'week')).toBe('2026-11-30')
    expect(periodEnd('2026-12-07', 'week')).toBe('2026-12-13')
    expect(periodStart('2026-12-31', 'month')).toBe('2026-12-01')
    expect(periodEnd('2026-02-01', 'month')).toBe('2026-02-28')
    expect(periodsFor('2026-12-10', 'week', 3)).toEqual(['2026-11-23', '2026-11-30', '2026-12-07'])
    expect(periodsFor('2026-01-15', 'month', 3)).toEqual(['2025-11-01', '2025-12-01', '2026-01-01'])
  })

  it('counts created and finished per week', () => {
    const weeks = periodsFor('2026-12-10', 'week', 2)
    expect(createdVsDone(TIMED, weeks, 'week')).toEqual([
      { key: '2026-11-30', created: 2, done: 1 },
      { key: '2026-12-07', created: 2, done: 1 },
    ])
  })

  it('draws one line, or one per value, and each point opens exactly its items', () => {
    const weeks = periodsFor('2026-12-10', 'week', 2)
    expect(trend(TIMED, weeks, 'week', 'created')).toEqual([
      { value: '', counts: [2, 2], total: 4 },
    ])
    const split = trend(TIMED, weeks, 'week', 'created', 'kind')
    expect(split).toEqual([
      { value: 'task', counts: [1, 2], total: 3 },
      { value: 'bug', counts: [1, 0], total: 1 },
    ])
    for (const [i, week] of weeks.entries()) {
      expect(matchingIn(TIMED, periodQuery('', 'created', week, 'week')!).length).toBe(
        createdVsDone(TIMED, weeks, 'week')[i]!.created,
      )
      expect(matchingIn(TIMED, periodQuery('', 'done', week, 'week')!).length).toBe(
        createdVsDone(TIMED, weeks, 'week')[i]!.done,
      )
    }
    expect(
      matchingIn(
        TIMED,
        periodQuery('', 'created', weeks[1]!, 'week', { dim: 'kind', value: 'task' })!,
      ),
    ).toEqual(['3', '4'])
  })
})

function matchingIn(rows: FilterRow[], query: string): string[] {
  const ids = new Set(applyItemFilters(rows, parseItemFilters(query), ctx).ids)
  return rows.filter((r) => ids.has(r.id)).map((r) => r.id)
}

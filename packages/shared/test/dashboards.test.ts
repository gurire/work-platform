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

import { describe, expect, it } from 'vitest'
import {
  activeFilterCount,
  applyItemFilters,
  emptyItemFilters,
  itemFiltersToQuery,
  parseItemFilters,
  type FilterRow,
  type ItemFilters,
} from '../src/item-filters.js'

const NOW = Date.parse('2026-12-03T06:00:00Z')
const ctx = { today: '2026-12-03', now: NOW, me: 'u1' }
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString()

const row = (key: string, over: Partial<FilterRow> = {}): FilterRow => ({
  id: key.toLowerCase(),
  key,
  title: `Item ${key}`,
  teamId: key.split('-')[0] ?? 'A',
  stageType: 'doing',
  ownerId: 'u1',
  priority: 'none',
  projectId: null,
  labels: [],
  dueOn: null,
  createdAt: ago(5),
  updatedAt: ago(1),
  comments: 0,
  files: 0,
  waitingOn: null,
  confirmedAt: ago(1),
  ...over,
})
const f = (over: Partial<ItemFilters>): ItemFilters => ({ ...emptyItemFilters(), ...over })

describe('query string round trip', () => {
  it('leaves defaults out and reads back the same filters', () => {
    expect(itemFiltersToQuery(emptyItemFilters())).toBe('')
    const filters = f({
      q: 'rainfall data',
      team: ['DATA', 'WEB'],
      stage: ['doing', 'review'],
      owner: ['none', 'u2'],
      due: 'overdue',
      stale: true,
      ids: ['DATA-1', 'WEB-12'],
      sort: 'due',
      dir: 'asc',
      page: 3,
    })
    const query = itemFiltersToQuery(filters)
    expect(query).toContain('team=DATA%2CWEB')
    expect(parseItemFilters(query)).toEqual(filters)
    expect(parseItemFilters(`?${query}`)).toEqual(filters)
  })

  it('drops values it does not know', () => {
    const got = parseItemFilters(
      'stage=doing,flying&priority=high,huge&sort=colour&page=-2&dueFrom=tomorrow&files=maybe',
    )
    expect(got.stage).toEqual(['doing'])
    expect(got.priority).toEqual(['high'])
    expect(got).toMatchObject({ sort: 'created', page: 1, dueFrom: '', files: '' })
  })

  it('counts active filters, not sort or page', () => {
    expect(activeFilterCount(emptyItemFilters())).toBe(0)
    expect(activeFilterCount(f({ team: ['A'], stale: true, sort: 'due', page: 2 }))).toBe(2)
  })
})

describe('applyItemFilters', () => {
  const rows = [
    row('A-1', { stageType: 'waiting', ownerId: null, priority: 'high', labels: ['monthly'] }),
    row('A-2', { stageType: 'doing', ownerId: 'u1', projectId: 'p1', dueOn: '2026-11-30' }),
    row('A-10', {
      stageType: 'review',
      ownerId: 'u2',
      projectId: 'p1',
      dueOn: '2026-12-05',
      files: 2,
    }),
    row('B-1', { stageType: 'done', ownerId: 'u2', dueOn: '2026-11-01', comments: 3 }),
    row('B-2', {
      stageType: 'doing',
      ownerId: 'u2',
      waitingOn: 'u1',
      confirmedAt: ago(9),
      labels: ['monthly', 'portal'],
    }),
  ]
  const keys = (filters: Partial<ItemFilters>) => applyItemFilters(rows, f(filters), ctx).ids

  it('filters by each kind of field', () => {
    expect(keys({ team: ['B'], sort: 'key', dir: 'asc' })).toEqual(['b-1', 'b-2'])
    expect(keys({ owner: ['none'] })).toEqual(['a-1'])
    expect(keys({ project: ['p1'], stage: ['review'] })).toEqual(['a-10'])
    expect(keys({ label: ['portal'] })).toEqual(['b-2'])
    expect(keys({ priority: ['high'] })).toEqual(['a-1'])
    expect(keys({ files: 'yes' })).toEqual(['a-10'])
    expect(keys({ comments: 'yes' })).toEqual(['b-1'])
    expect(keys({ waiting: 'me' })).toEqual(['b-2'])
    expect(keys({ stale: true })).toEqual(['b-2'])
  })

  it('treats overdue and due-this-week as open work only', () => {
    expect(keys({ due: 'overdue' })).toEqual(['a-2'])
    expect(keys({ due: 'week' })).toEqual(['a-10'])
    expect(keys({ due: 'none', sort: 'key', dir: 'asc' })).toEqual(['a-1', 'b-2'])
    expect(keys({ dueFrom: '2026-11-15', dueTo: '2026-12-01' })).toEqual(['a-2'])
  })

  it('sorts keys by their number, and puts undated items last when sorting by due date', () => {
    expect(keys({ sort: 'key', dir: 'asc' })).toEqual(['a-1', 'a-2', 'a-10', 'b-1', 'b-2'])
    expect(keys({ sort: 'key', dir: 'desc' })).toEqual(['b-2', 'b-1', 'a-10', 'a-2', 'a-1'])
    expect(keys({ sort: 'due', dir: 'asc' }).slice(0, 3)).toEqual(['b-1', 'a-2', 'a-10'])
    expect(keys({ sort: 'due', dir: 'desc' }).slice(0, 3)).toEqual(['a-10', 'a-2', 'b-1'])
  })

  it('counts each filter’s options as if that filter were off', () => {
    const got = applyItemFilters(rows, f({ team: ['A'], stage: ['doing'] }), ctx)
    expect(got.total).toBe(1)
    // The strip ignores the stage filter but keeps the team filter.
    expect(got.strip).toEqual({ waiting: 1, doing: 1, review: 1, done: 0 })
    // The team options ignore the team filter but keep the stage filter.
    expect(got.facets.team).toEqual({ A: 1, B: 1 })
    expect(got.facets.owner).toEqual({ u1: 1 })
  })

  it('reports pasted keys that match nothing', () => {
    const got = applyItemFilters(
      rows,
      f({ ids: ['A-2', 'B-2', 'Z-9'], sort: 'key', dir: 'asc' }),
      ctx,
    )
    expect(got.ids).toEqual(['a-2', 'b-2'])
    expect(got.missingIds).toEqual(['Z-9'])
  })
})

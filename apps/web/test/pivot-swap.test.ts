import { describe, expect, it } from 'vitest'
import type { WidgetData } from '../src/app/core-api'
import { swapPivot } from '../src/app/pivot-swap'

const cell = (count: number, query: string | null) => ({ count, query })
const data: WidgetData = {
  total: 6,
  query: 'team=T',
  cols: [
    { value: 'a', label: 'A', total: 4, query: 'c=a' },
    { value: 'b', label: 'B', total: 2, query: 'c=b' },
  ],
  rows: [
    { value: 'x', label: 'X', total: 3, query: 'r=x', cells: [cell(1, 'x-a'), cell(2, 'x-b')] },
    { value: 'y', label: 'Y', total: 3, query: 'r=y', cells: [cell(3, 'y-a'), cell(0, null)] },
  ],
}

describe('swapping a pivot table', () => {
  it('turns rows into columns, keeping every count, total and link with its cell', () => {
    const s = swapPivot(data)
    expect(s.cols?.map((c) => [c.label, c.total, c.query])).toEqual([
      ['X', 3, 'r=x'],
      ['Y', 3, 'r=y'],
    ])
    expect(s.rows?.map((r) => [r.label, r.total, r.cells.map((c) => c.count)])).toEqual([
      ['A', 4, [1, 3]],
      ['B', 2, [2, 0]],
    ])
    expect(s.rows?.[0]?.cells[1]).toEqual(cell(3, 'y-a'))
    expect(s.total).toBe(6)
  })

  it('gives back the original when swapped twice', () => {
    expect(swapPivot(swapPivot(data))).toEqual(data)
  })
})

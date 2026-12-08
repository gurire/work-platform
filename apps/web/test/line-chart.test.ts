import { describe, expect, it } from 'vitest'
import { niceMax, runningTotals } from '../src/app/line-chart'

describe('line chart helpers', () => {
  it('ends the axis on a round number at or above the largest value', () => {
    expect(niceMax(0)).toBe(4)
    expect(niceMax(3)).toBe(4)
    expect(niceMax(7)).toBe(10)
    expect(niceMax(18)).toBe(20)
    expect(niceMax(21)).toBe(25)
    expect(niceMax(260)).toBe(500)
    expect(niceMax(1000)).toBe(1000)
  })

  it('adds counts up into running totals', () => {
    expect(runningTotals([2, 0, 3, 1])).toEqual([2, 2, 5, 6])
    expect(runningTotals([])).toEqual([])
  })
})

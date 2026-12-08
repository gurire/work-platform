import { describe, expect, it } from 'vitest'
import type { WidgetData } from '../src/app/core-api'
import { csvCell, csvFileName, moveTo, toCsv, widgetRows } from '../src/app/widget-csv'

const base = { total: 5, query: '' }

describe('a widget as a CSV file', () => {
  it('quotes awkward text and defuses anything that looks like a formula', () => {
    expect(csvCell('plain')).toBe('plain')
    expect(csvCell('a, b')).toBe('"a, b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(csvCell('@home')).toBe("'@home")
    expect(csvCell(-3)).toBe('-3')
    expect(csvCell(null)).toBe('')
  })

  it('writes a breakdown with its total', () => {
    const data: WidgetData = {
      ...base,
      buckets: [
        { value: 'a', label: 'Doing', count: 3, query: null },
        { value: 'b', label: 'Done', count: 2, query: null },
      ],
    }
    expect(toCsv(widgetRows('breakdown', data)!)).toBe(
      'Value,Items\r\nDoing,3\r\nDone,2\r\nTotal,5',
    )
  })

  it('writes a pivot with totals on both sides', () => {
    const data: WidgetData = {
      ...base,
      cols: [
        { value: 'h', label: 'High', total: 4, query: null },
        { value: 'l', label: 'Low', total: 1, query: null },
      ],
      rows: [
        {
          value: 'a',
          label: 'Doing',
          total: 3,
          query: null,
          cells: [
            { count: 2, query: null },
            { count: 1, query: null },
          ],
        },
        {
          value: 'b',
          label: 'Done',
          total: 2,
          query: null,
          cells: [
            { count: 2, query: null },
            { count: 0, query: null },
          ],
        },
      ],
    }
    expect(widgetRows('pivot', data)).toEqual([
      ['', 'High', 'Low', 'Total'],
      ['Doing', 2, 1, 3],
      ['Done', 2, 0, 2],
      ['Total', 4, 1, 5],
    ])
  })

  it('writes a chart over time, as counts or as running totals', () => {
    const data: WidgetData = {
      ...base,
      period: 'month',
      periods: [
        { key: '2026-10-01', label: 'Oct 2026' },
        { key: '2026-11-01', label: 'Nov 2026' },
      ],
      series: [
        { value: 'created', label: 'Created', total: 5, counts: [2, 3], queries: [null, null] },
      ],
    }
    expect(widgetRows('created_done', data)).toEqual([
      ['Month', 'Created'],
      ['2026-10-01', 2],
      ['2026-11-01', 3],
    ])
    expect(widgetRows('trend', data, { cumulative: true })![2]).toEqual(['2026-11-01', 5])
  })

  it('names the file after the widget', () => {
    expect(csvFileName('Created vs finished!', '2026-12-08')).toBe(
      'created-vs-finished-2026-12-08.csv',
    )
    expect(csvFileName('???', '2026-12-08')).toBe('widget-2026-12-08.csv')
  })

  it('moves a widget to where another sits', () => {
    expect(moveTo(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd'])
    expect(moveTo(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c'])
    expect(moveTo(['a', 'b'], 'a', 'a')).toEqual(['a', 'b'])
    expect(moveTo(['a', 'b'], 'x', 'a')).toEqual(['a', 'b'])
  })
})

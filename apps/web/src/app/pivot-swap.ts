/**
 * Swapping the two sides of a pivot table: rows become columns and columns become rows. The
 * counts, the totals and the link behind each cell stay with their cell.
 */
import type { WidgetData } from './core-api'

export function swapPivot(data: WidgetData): WidgetData {
  const rows = data.rows ?? []
  const cols = data.cols ?? []
  return {
    ...data,
    cols: rows.map((r) => ({ value: r.value, label: r.label, total: r.total, query: r.query })),
    rows: cols.map((c, j) => ({
      value: c.value,
      label: c.label,
      total: c.total,
      query: c.query,
      cells: rows.map((r) => r.cells[j] ?? { count: 0, query: null }),
    })),
  }
}

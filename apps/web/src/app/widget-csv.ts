/**
 * A dashboard widget as a CSV file: exactly the numbers on screen, which are already only the
 * items this reader may see. Built in the browser, so nothing new is fetched.
 */
import type { Widget, WidgetData } from './core-api'

/** One cell. Text that starts like a formula is prefixed so a spreadsheet does not run it. */
export function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value)
  const safe = typeof value !== 'number' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

type Cell = string | number | null

/** The rows of a widget's table, heading first; null when there is nothing to download. */
export function widgetRows(
  kind: Widget['kind'],
  data: WidgetData,
  options: { cumulative?: boolean } = {},
): Cell[][] | null {
  if (kind === 'number') return [['Items'], [data.total]]
  if (kind === 'breakdown') {
    const buckets = data.buckets ?? []
    return [
      ['Value', 'Items'],
      ...buckets.map((b): Cell[] => [b.label, b.count]),
      ['Total', data.total],
    ]
  }
  if (kind === 'pivot') {
    const cols = data.cols ?? []
    const rows = data.rows ?? []
    return [
      ['', ...cols.map((c) => c.label), 'Total'],
      ...rows.map((r): Cell[] => [r.label, ...r.cells.map((c) => c.count), r.total]),
      ['Total', ...cols.map((c) => c.total), data.total],
    ]
  }
  if (kind === 'created_done' || kind === 'trend') {
    const periods = data.periods ?? []
    const series = (data.series ?? []).map((s) => {
      if (!options.cumulative) return { label: s.label, counts: s.counts }
      let sum = 0
      return { label: `${s.label} (running total)`, counts: s.counts.map((c) => (sum += c)) }
    })
    return [
      [data.period === 'month' ? 'Month' : 'Week starting', ...series.map((s) => s.label)],
      ...periods.map((p, i): Cell[] => [p.key, ...series.map((s) => s.counts[i] ?? 0)]),
    ]
  }
  if (kind === 'list') {
    const items = data.items ?? []
    return [
      ['Key', 'Title', 'Stage', 'Owner'],
      ...items.map((i): Cell[] => [i.key, i.title, i.stage, i.owner]),
    ]
  }
  return null
}

export function toCsv(rows: Cell[][]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n')
}

/** A file name from a widget's title: letters, digits and dashes only. */
export function csvFileName(title: string, day = new Date().toISOString().slice(0, 10)): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `${slug || 'widget'}-${day}.csv`
}

/** Hands the file to the browser. The mark at the start makes Excel read it as UTF-8. */
export function downloadCsv(name: string, text: string): void {
  const url = URL.createObjectURL(
    new Blob([`${String.fromCharCode(0xfeff)}${text}`], { type: 'text/csv;charset=utf-8' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Moves one id to where another sits, shifting the rest along. */
export function moveTo(ids: readonly string[], moving: string, target: string): string[] {
  const from = ids.indexOf(moving)
  const to = ids.indexOf(target)
  if (from < 0 || to < 0 || from === to) return [...ids]
  const next = ids.filter((id) => id !== moving)
  next.splice(to, 0, moving)
  return next
}

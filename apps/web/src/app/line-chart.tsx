/**
 * A line chart of counts over weeks or months (dashboards.tsx). One axis, thin lines, a point
 * per period that opens the items behind it, and the same numbers as a table underneath, so
 * nothing depends on colour or on hovering.
 */
import type { Series } from './core-api'
import { hrefFor } from './routes'

const W = 640
const H = 220
const LEFT = 40
const RIGHT = 14
const TOP = 12
const BOTTOM = 28

/** A round number at or above the largest value, so the axis ends on a clean tick. */
export function niceMax(value: number): number {
  if (value <= 4) return 4
  const power = 10 ** Math.floor(Math.log10(value))
  for (const step of [1, 2, 2.5, 5, 10]) if (step * power >= value) return step * power
  return 10 * power
}

/** Running totals, for "how far ahead or behind are we". */
export function runningTotals(counts: readonly number[]): number[] {
  let sum = 0
  return counts.map((c) => (sum += c))
}

export function LineChart({
  periods,
  series,
  cumulative = false,
  label,
}: {
  periods: { key: string; label: string }[]
  series: Series[]
  cumulative?: boolean
  label: string
}) {
  const lines = series.map((s, i) => ({
    ...s,
    tone: s.value === '__other__' ? 'mx-series-other' : `mx-series-${(i % 7) + 1}`,
    shown: cumulative ? runningTotals(s.counts) : s.counts,
  }))
  const top = niceMax(Math.max(0, ...lines.flatMap((l) => l.shown)))
  const n = periods.length
  const x = (i: number) => LEFT + (n <= 1 ? 0.5 : i / (n - 1)) * (W - LEFT - RIGHT)
  const y = (v: number) => TOP + (1 - v / top) * (H - TOP - BOTTOM)
  const ticks = [0, top / 4, top / 2, (3 * top) / 4, top]
  // About six labels along the bottom, always including the last period.
  const every = Math.max(1, Math.ceil(n / 6))
  const labelled = (i: number) => (n - 1 - i) % every === 0
  return (
    <div className="mx-stack">
      <svg viewBox={`0 0 ${W} ${H}`} className="mx-line-chart" role="img" aria-label={label}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="mx-chart-grid" x1={LEFT} x2={W - RIGHT} y1={y(t)} y2={y(t)} />
            <text className="mx-chart-axis" x={LEFT - 6} y={y(t) + 3} textAnchor="end">
              {Number.isInteger(t) ? t : ''}
            </text>
          </g>
        ))}
        {periods.map((p, i) =>
          labelled(i) ? (
            <text
              key={p.key}
              className="mx-chart-axis"
              x={x(i)}
              y={H - 8}
              textAnchor={i === n - 1 && n > 1 ? 'end' : 'middle'}
            >
              {p.label}
            </text>
          ) : null,
        )}
        {lines.map((l) => (
          <polyline
            key={l.value}
            className={`mx-chart-line ${l.tone}`}
            points={l.shown.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
          />
        ))}
        {lines.map((l) =>
          l.shown.map((v, i) => {
            const query = cumulative ? null : l.queries[i]
            const dot = (
              <g className={l.tone}>
                {/* A larger, invisible target: the point itself is small. */}
                <circle className="mx-chart-hit" cx={x(i)} cy={y(v)} r="9" />
                <circle className="mx-chart-dot" cx={x(i)} cy={y(v)} r={n > 40 ? 2 : 3} />
                <title>{`${periods[i]?.label ?? ''} · ${l.label}: ${v}`}</title>
              </g>
            )
            return query && l.counts[i] ? (
              <a key={`${l.value}:${i}`} href={hrefFor({ page: 'items', query })}>
                {dot}
              </a>
            ) : (
              <g key={`${l.value}:${i}`}>{dot}</g>
            )
          }),
        )}
      </svg>
      <div className="mx-row mx-chart-legend">
        {lines.map((l) => (
          <span key={l.value} className="mx-row">
            <span className={`mx-swatch ${l.tone}`} aria-hidden="true" />
            {l.label}
            <span className="md-meta mx-tnum">{l.total}</span>
          </span>
        ))}
      </div>
      <details className="mx-imported-log">
        <summary>Show the numbers</summary>
        <div className="mx-pivot-wrap">
          <table className="mx-pivot">
            <thead>
              <tr>
                <td />
                {lines.map((l) => (
                  <th key={l.value} scope="col">
                    {l.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {periods.map((p, i) => (
                <tr key={p.key}>
                  <th scope="row">{p.label}</th>
                  {lines.map((l) => {
                    const query = cumulative ? null : l.queries[i]
                    return (
                      <td key={l.value}>
                        {query && l.counts[i] ? (
                          <a href={hrefFor({ page: 'items', query })}>{l.shown[i]}</a>
                        ) : (
                          l.shown[i]
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

/** Upright bars for a breakdown: the same counts as the horizontal bars, turned round. */
export function Columns({
  buckets,
}: {
  buckets: { value: string; label: string; count: number; query: string | null }[]
}) {
  const top = niceMax(Math.max(0, ...buckets.map((b) => b.count)))
  const n = Math.max(1, buckets.length)
  const band = (W - LEFT - RIGHT) / n
  const width = Math.min(46, band * 0.6)
  const y = (v: number) => TOP + (1 - v / top) * (H - TOP - BOTTOM)
  const short = (text: string) => {
    const room = Math.max(4, Math.floor(band / 6.2))
    return text.length > room ? `${text.slice(0, room - 1)}…` : text
  }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mx-line-chart" role="img" aria-label="Column chart">
      {[0, top / 2, top].map((t) => (
        <g key={t}>
          <line className="mx-chart-grid" x1={LEFT} x2={W - RIGHT} y1={y(t)} y2={y(t)} />
          <text className="mx-chart-axis" x={LEFT - 6} y={y(t) + 3} textAnchor="end">
            {Number.isInteger(t) ? t : ''}
          </text>
        </g>
      ))}
      {buckets.map((b, i) => {
        const cx = LEFT + band * (i + 0.5)
        const bar = (
          <g>
            <rect
              className="mx-chart-bar"
              x={cx - width / 2}
              y={y(b.count)}
              width={width}
              height={Math.max(0, y(0) - y(b.count))}
              rx="3"
            />
            <title>{`${b.label}: ${b.count}`}</title>
          </g>
        )
        return (
          <g key={b.value}>
            {b.query ? <a href={hrefFor({ page: 'items', query: b.query })}>{bar}</a> : bar}
            <text className="mx-chart-value" x={cx} y={y(b.count) - 4} textAnchor="middle">
              {b.count}
            </text>
            <text className="mx-chart-axis" x={cx} y={H - 8} textAnchor="middle">
              {short(b.label)}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

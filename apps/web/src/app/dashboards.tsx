/**
 * Dashboards people build (docs/dashboards-plan.md): a named page of widgets, each counting the
 * items an Items list filter matches. Every slice, bar, cell and row opens those items.
 *
 * Charts are drawn here as SVG. Colours are a fixed categorical order checked for colour-blind
 * separation on this app's dark and light surfaces; every chart also lists its numbers as text,
 * so no value is carried by colour alone.
 */
import { ArrowLeftRight, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { DASH_LIMITS } from '@wm/shared'
import type { ReactNode } from 'react'
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  StatusTag,
  Switch,
} from '../design/components'
import {
  dashboardsApi,
  savedViewsApi,
  type Bucket,
  type Widget,
  type WidgetData,
  type WidgetKindName,
  type WidgetSettings,
} from './core-api'
import { useAppData, useLoad } from './data'
import { swapPivot } from './pivot-swap'
import { hrefFor } from './routes'

const itemsHref = (query: string) => hrefFor({ page: 'items', query })
const OTHER = '__other__'
/** How many slices get a colour of their own; the rest are drawn together as "Other". */
const PIE_SLICES = 7

const KIND_LABEL: Record<WidgetKindName, string> = {
  number: 'Number',
  breakdown: 'Breakdown (pie or bars)',
  pivot: 'Pivot table',
  list: 'List',
}

const percent = (part: number, whole: number) =>
  whole === 0 ? '0%' : `${Math.round((part / whole) * 1000) / 10}%`

/* ---------- Charts ---------- */

/** A ring split by share. Slices are separated by a gap in the surface colour. */
function Pie({ buckets, total }: { buckets: Bucket[]; total: number }) {
  const shown = buckets.filter((b) => b.value !== OTHER).slice(0, PIE_SLICES)
  const rest = buckets.reduce((sum, b) => sum + b.count, 0) - shown.reduce((s, b) => s + b.count, 0)
  const parts = [
    ...shown.map((b, i) => ({ ...b, tone: `mx-series-${i + 1}` })),
    ...(rest > 0
      ? [{ value: OTHER, label: 'Other', count: rest, query: null, tone: 'mx-series-other' }]
      : []),
  ]
  const sum = parts.reduce((s, p) => s + p.count, 0)
  const R = 54
  const C = 2 * Math.PI * R
  let offset = 0
  return (
    <svg
      viewBox="0 0 140 140"
      className="mx-pie"
      role="img"
      aria-label={`Pie chart of ${total} items`}
    >
      <g transform="rotate(-90 70 70)">
        {parts.map((p) => {
          const length = sum === 0 ? 0 : (p.count / sum) * C
          const arc = (
            <circle
              className={`mx-pie-slice ${p.tone}`}
              cx="70"
              cy="70"
              r={R}
              strokeDasharray={`${Math.max(0, length - 2)} ${C - Math.max(0, length - 2)}`}
              strokeDashoffset={-offset}
            >
              <title>{`${p.label}: ${p.count} (${percent(p.count, sum)})`}</title>
            </circle>
          )
          offset += length
          return p.query ? (
            <a key={p.value} href={itemsHref(p.query)}>
              {arc}
            </a>
          ) : (
            <g key={p.value}>{arc}</g>
          )
        })}
      </g>
      <text x="70" y="68" textAnchor="middle" className="mx-pie-total">
        {total}
      </text>
      <text x="70" y="84" textAnchor="middle" className="mx-pie-unit">
        items
      </text>
    </svg>
  )
}

/** Every bucket as a row: the table view of a chart, and its legend. */
function Legend({ buckets, coloured }: { buckets: Bucket[]; coloured: boolean }) {
  const sum = buckets.reduce((s, b) => s + b.count, 0)
  const max = Math.max(1, ...buckets.map((b) => b.count))
  return (
    <table className="mx-legend">
      <tbody>
        {buckets.map((b, i) => {
          const tone =
            b.value === OTHER || i >= PIE_SLICES ? 'mx-series-other' : `mx-series-${i + 1}`
          return (
            <tr key={b.value}>
              <th scope="row">
                {coloured ? <span className={`mx-swatch ${tone}`} aria-hidden="true" /> : null}
                {b.query ? <a href={itemsHref(b.query)}>{b.label}</a> : b.label}
              </th>
              {coloured ? null : (
                <td className="mx-bar-cell">
                  <span className="mx-bar" style={{ width: `${(b.count / max) * 100}%` }} />
                </td>
              )}
              <td className="mx-num">{b.count}</td>
              <td className="mx-num md-meta">{percent(b.count, sum)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Breakdown({ data, chart }: { data: WidgetData; chart: 'pie' | 'bars' }) {
  const buckets = data.buckets ?? []
  if (buckets.length === 0) return <p className="md-meta">Nothing matches.</p>
  return chart === 'pie' ? (
    <div className="mx-breakdown">
      <Pie buckets={buckets} total={data.total} />
      <Legend buckets={buckets} coloured />
    </div>
  ) : (
    <Legend buckets={buckets} coloured={false} />
  )
}

function Pivot({ data }: { data: WidgetData }) {
  const cols = data.cols ?? []
  const rows = data.rows ?? []
  if (rows.length === 0) return <p className="md-meta">Nothing matches.</p>
  const link = (count: number, query: string | null) =>
    count === 0 ? (
      <span className="mx-pivot-zero">0</span>
    ) : query ? (
      <a href={itemsHref(query)}>{count}</a>
    ) : (
      count
    )
  return (
    <div className="mx-pivot-wrap">
      <table className="mx-pivot">
        <thead>
          <tr>
            <td />
            {cols.map((c) => (
              <th key={c.value} scope="col">
                {c.label}
              </th>
            ))}
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.value}>
              <th scope="row">{r.label}</th>
              {r.cells.map((cell, j) => (
                <td key={cols[j]?.value ?? j}>{link(cell.count, cell.query)}</td>
              ))}
              <td className="mx-pivot-total">{link(r.total, r.query)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            {cols.map((c) => (
              <td key={c.value}>{link(c.total, c.query)}</td>
            ))}
            <td className="mx-pivot-total">{link(data.total, data.query)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function ItemList({ data }: { data: WidgetData }) {
  const items = data.items ?? []
  if (items.length === 0) return <p className="md-meta">Nothing matches.</p>
  return (
    <div className="mx-stack">
      {items.map((item) => (
        <a key={item.key} className="mx-dash-item" href={hrefFor({ page: 'item', key: item.key })}>
          <span className="mx-mono">{item.key}</span>
          <span className="mx-grow mx-clip" title={item.title}>
            {item.title}
          </span>
          <StatusTag type={item.stageType} name={item.stage} />
        </a>
      ))}
      {data.total > items.length ? (
        <a className="md-meta" href={itemsHref(data.query)}>
          All {data.total} in the Items list
        </a>
      ) : null}
    </div>
  )
}

function WidgetCard({
  widget,
  canEdit,
  onRemove,
  onSwap,
}: {
  widget: Widget
  canEdit: boolean
  onRemove: () => void
  /** Saves the swapped sides. Without it the swap is for this visit only. */
  onSwap?: (() => void) | undefined
}) {
  // Someone who cannot change the dashboard can still turn a pivot round for themselves.
  const [turned, setTurned] = useState(false)
  const data = widget.data && turned ? swapPivot(widget.data) : widget.data
  return (
    <Card className={widget.width === 2 ? 'mx-widget mx-widget-wide' : 'mx-widget'}>
      <div className="mx-row mx-spread">
        <h2 className="md-h2">{widget.title}</h2>
        <span className="mx-row">
          {data ? (
            <a className="md-meta" href={itemsHref(data.query)}>
              {data.total} {data.total === 1 ? 'item' : 'items'}
            </a>
          ) : null}
          {data && widget.kind === 'pivot' ? (
            <IconButton
              small
              label={`Swap rows and columns of ${widget.title}`}
              onClick={() => (onSwap ? onSwap() : setTurned((t) => !t))}
            >
              <ArrowLeftRight size={14} />
            </IconButton>
          ) : null}
          {canEdit ? (
            <IconButton small label={`Remove ${widget.title}`} onClick={onRemove}>
              <Trash2 size={14} />
            </IconButton>
          ) : null}
        </span>
      </div>
      {!data ? (
        <p className="md-meta">
          {widget.unavailable === 'not_available_yet'
            ? 'This kind of widget is not available yet.'
            : 'This uses a field you cannot see.'}
        </p>
      ) : widget.kind === 'number' ? (
        <a className="mx-widget-number" href={itemsHref(data.query)}>
          {data.total}
        </a>
      ) : widget.kind === 'breakdown' ? (
        <Breakdown data={data} chart={widget.settings.chart === 'bars' ? 'bars' : 'pie'} />
      ) : widget.kind === 'pivot' ? (
        <Pivot data={data} />
      ) : (
        <ItemList data={data} />
      )}
    </Card>
  )
}

/* ---------- Adding a widget ---------- */

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string
  hint?: string
  error?: string | undefined
  children: ReactNode
}) {
  return (
    <label className="md-field">
      <span className="md-field-label">{label}</span>
      {children}
      {hint ? <span className="md-meta">{hint}</span> : null}
      {error ? <span className="md-field-error">{error}</span> : null}
    </label>
  )
}

function AddWidget({ dashboardId, onDone }: { dashboardId: string; onDone: () => void }) {
  const { teams } = useAppData()
  const [open, setOpen] = useState(false)
  const fields = useLoad(
    () => (open ? dashboardsApi.fields() : Promise.resolve([])),
    `dash-fields:${open}`,
  )
  const views = useLoad(
    () => (open ? savedViewsApi.list() : Promise.resolve([])),
    `dash-views:${open}`,
  )
  const [title, setTitle] = useState('')
  const [source, setSource] = useState('')
  const [kind, setKind] = useState<WidgetKindName>('breakdown')
  const [by, setBy] = useState('status')
  const [cols, setCols] = useState('owner')
  const [chart, setChart] = useState<'pie' | 'bars'>('pie')
  const [wide, setWide] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const settings: WidgetSettings =
    kind === 'breakdown' ? { by, chart } : kind === 'pivot' ? { rows: by, cols } : {}
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await dashboardsApi.addWidget(dashboardId, {
        title: title.trim(),
        kind,
        width: wide || kind === 'pivot' ? 2 : 1,
        query: source,
        settings,
      })
      setOpen(false)
      setTitle('')
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const fieldOptions = (fields.data ?? []).map((f) => (
    <option key={f.value} value={f.value}>
      {f.label}
    </option>
  ))
  return (
    <>
      <Button kind="primary" icon={<Plus size={16} />} onClick={() => setOpen(true)}>
        Add widget
      </Button>
      <Dialog
        open={open}
        title="Add a widget"
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button kind="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              kind="primary"
              loading={busy}
              disabled={!title.trim() || (kind === 'pivot' && by === cols)}
              onClick={() => void save()}
            >
              Add
            </Button>
          </>
        }
      >
        <div className="mx-stack">
          <Field label="Title">
            <input
              className="md-input"
              value={title}
              maxLength={DASH_LIMITS.title}
              placeholder="Open tickets by stage"
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field
            label="Items to count"
            hint="A saved view from the Items list, or everything in a team."
          >
            <select
              className="md-select"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="">Everything I can see</option>
              <optgroup label="Teams">
                {teams.map((t) => (
                  <option key={t.id} value={`team=${encodeURIComponent(t.id)}`}>
                    Everything in {t.name}
                  </option>
                ))}
              </optgroup>
              {(views.data ?? []).length > 0 ? (
                <optgroup label="Saved views">
                  {(views.data ?? []).map((v) => (
                    <option key={v.id} value={v.query}>
                      {v.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </Field>
          <Field label="Show as">
            <select
              className="md-select"
              value={kind}
              onChange={(e) => setKind(e.target.value as WidgetKindName)}
            >
              {(Object.keys(KIND_LABEL) as WidgetKindName[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </Field>
          {kind === 'breakdown' || kind === 'pivot' ? (
            <Field label={kind === 'pivot' ? 'Rows' : 'Count by'}>
              <select className="md-select" value={by} onChange={(e) => setBy(e.target.value)}>
                {fieldOptions}
              </select>
            </Field>
          ) : null}
          {kind === 'pivot' ? (
            <Field
              label="Columns"
              error={by === cols ? 'Rows and columns must be different fields.' : undefined}
            >
              <select className="md-select" value={cols} onChange={(e) => setCols(e.target.value)}>
                {fieldOptions}
              </select>
            </Field>
          ) : null}
          {kind === 'breakdown' ? (
            <Field label="Chart">
              <select
                className="md-select"
                value={chart}
                onChange={(e) => setChart(e.target.value as 'pie' | 'bars')}
              >
                <option value="pie">Pie</option>
                <option value="bars">Bars</option>
              </select>
            </Field>
          ) : null}
          {kind !== 'pivot' ? (
            <Switch checked={wide} onChange={setWide} label="Full width" />
          ) : null}
          {error ? <span className="md-field-error">{error}</span> : null}
        </div>
      </Dialog>
    </>
  )
}

/* ---------- Pages ---------- */

/** One dashboard. */
export function BoardPage({ id }: { id: string }) {
  const [version, setVersion] = useState(0)
  const loaded = useLoad(() => dashboardsApi.get(id), `board:${id}:${version}`)
  const [error, setError] = useState<string | null>(null)
  const reload = () => setVersion((v) => v + 1)
  const act = async (fn: () => Promise<unknown>, after: () => void = reload) => {
    setError(null)
    try {
      await fn()
      after()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  if (loaded.error)
    return (
      <div className="mx-page">
        <EmptyState
          title="This dashboard is not here"
          text="It may be private, or it was deleted."
          action={<a href={hrefFor({ page: 'dashboard' })}>All dashboards</a>}
        />
      </div>
    )
  const d = loaded.data
  if (!d) return <div className="mx-page md-meta">Loading…</div>
  return (
    <div className="mx-page mx-page-wide">
      <header className="mx-page-head mx-head-row">
        <div>
          <a className="md-meta" href={hrefFor({ page: 'dashboard' })}>
            Dashboards
          </a>
          <h1 className="md-h1">{d.name}</h1>
          <p className="mx-intro">
            {d.shared ? 'Shared with everyone. ' : 'Only you can see this. '}
            Numbers count the items you are allowed to see.
          </p>
        </div>
        {d.canEdit ? (
          <div className="mx-row">
            <Switch
              checked={d.shared}
              label="Shared"
              onChange={(shared) => void act(() => dashboardsApi.update(d.id, { shared }))}
            />
            <AddWidget dashboardId={d.id} onDone={reload} />
            <Button
              kind="danger"
              onClick={() => {
                if (window.confirm(`Delete the dashboard "${d.name}"?`))
                  void act(
                    () => dashboardsApi.remove(d.id),
                    () => (window.location.hash = hrefFor({ page: 'dashboard' })),
                  )
              }}
            >
              Delete
            </Button>
          </div>
        ) : null}
      </header>
      {error ? <p className="md-field-error">{error}</p> : null}
      {d.widgets.length === 0 ? (
        <EmptyState
          title="No widgets yet"
          text={
            d.canEdit
              ? 'Add a widget to count items by stage, owner, or any field your teams use.'
              : 'Its owner has not added anything yet.'
          }
        />
      ) : (
        <div className="mx-widgets">
          {d.widgets.map((w) => (
            <WidgetCard
              key={w.id}
              widget={w}
              canEdit={d.canEdit}
              onRemove={() => void act(() => dashboardsApi.removeWidget(w.id))}
              onSwap={
                d.canEdit && w.settings.rows && w.settings.cols
                  ? () =>
                      void act(() =>
                        dashboardsApi.updateWidget(w.id, {
                          settings: { rows: w.settings.cols ?? '', cols: w.settings.rows ?? '' },
                        }),
                      )
                  : undefined
              }
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** The list of dashboards, shown on the Dashboard page beside the fixed overview. */
export function BoardsList() {
  const loaded = useLoad(() => dashboardsApi.list(), 'boards')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const data = loaded.data
  if (loaded.error) return <p className="md-field-error">{loaded.error}</p>
  if (!data) return <p className="md-meta">Loading…</p>
  const create = async () => {
    setError(null)
    try {
      const made = await dashboardsApi.create(name.trim())
      window.location.hash = hrefFor({ page: 'board', id: made.id })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <div className="mx-stack">
      {data.canCreate ? (
        <form
          className="mx-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) void create()
          }}
        >
          <input
            className="md-input mx-board-name"
            aria-label="Name of a new dashboard"
            placeholder="Name of a new dashboard"
            value={name}
            maxLength={DASH_LIMITS.name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button kind="primary" type="submit" disabled={!name.trim()}>
            Create dashboard
          </Button>
        </form>
      ) : (
        <p className="md-meta">Team admins and org admins can create dashboards and share them.</p>
      )}
      {error ? <span className="md-field-error">{error}</span> : null}
      {data.dashboards.length === 0 ? (
        <EmptyState
          title="No dashboards yet"
          text={data.canCreate ? 'Create one above.' : 'Nothing has been shared with you yet.'}
        />
      ) : (
        <div className="mx-boards">
          {data.dashboards.map((d) => (
            <a key={d.id} className="mx-board-card" href={hrefFor({ page: 'board', id: d.id })}>
              <span className="md-strong">{d.name}</span>
              <span className="md-meta">
                {d.widgets} {d.widgets === 1 ? 'widget' : 'widgets'} ·{' '}
                {d.mine ? (d.shared ? 'Yours, shared' : 'Yours, private') : `Shared by ${d.owner}`}
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

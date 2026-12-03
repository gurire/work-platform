/**
 * Tools of the Items list (specs/items-list.md, DRAFT): saved views and the bulk-change bar.
 */
import { ChevronDown, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { itemFiltersToQuery, parseItemFilters, PRIORITIES, SAVED_VIEW_LIMITS } from '@wm/shared'
import { Button, Dialog, IconButton } from '../design/components'
import { bulkApi, savedViewsApi, type BulkResult } from './core-api'
import { useAppData, useLoad } from './data'
import { hrefFor } from './routes'

/** A view is the filters, sort and columns; the page number is not part of it. */
const withoutPage = (query: string) => itemFiltersToQuery({ ...parseItemFilters(query), page: 1 })

export function ViewsMenu({
  query,
  open,
  onOpen,
}: {
  query: string
  open: boolean
  onOpen: (open: boolean) => void
}) {
  const loaded = useLoad(() => savedViewsApi.list(), 'saved-views')
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const [shared, setShared] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const views = loaded.data ?? []
  const here = withoutPage(query)
  const current = views.find((v) => v.query === here)
  const act = async (fn: () => Promise<unknown>) => {
    setError(null)
    try {
      await fn()
      loaded.reload()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }
  return (
    <span className="mx-filter mx-filter-end">
      <button
        type="button"
        className={current ? 'mx-filter-btn mx-filter-on' : 'mx-filter-btn'}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => onOpen(!open)}
      >
        {current ? `View: ${current.name}` : 'Views'}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="md-menu mx-filter-pop" role="group" aria-label="Saved views">
          {views.length === 0 ? (
            <span className="mx-palette-empty">No saved views yet.</span>
          ) : null}
          <div className="mx-filter-list">
            {views.map((v) => (
              <span key={v.id} className="mx-view-row">
                <a
                  className="md-menu-item mx-view-link"
                  href={hrefFor({ page: 'items', query: v.query })}
                  aria-current={v.id === current?.id ? 'true' : undefined}
                  onClick={() => onOpen(false)}
                >
                  <span className="mx-clip">{v.name}</span>
                  {v.shared ? (
                    <span className="md-meta">{v.mine ? 'shared' : 'shared with you'}</span>
                  ) : null}
                </a>
                {v.mine ? (
                  <IconButton
                    small
                    label={`Delete the view ${v.name}`}
                    onClick={() => void act(() => savedViewsApi.remove(v.id))}
                  >
                    <Trash2 size={14} />
                  </IconButton>
                ) : null}
              </span>
            ))}
          </div>
          <button
            type="button"
            className="md-menu-item"
            disabled={Boolean(current)}
            onClick={() => {
              setName('')
              setShared(false)
              setError(null)
              setSaving(true)
              onOpen(false)
            }}
          >
            {current ? 'This view is already saved' : 'Save this view…'}
          </button>
          {error && !saving ? <span className="md-field-error">{error}</span> : null}
        </div>
      ) : null}
      <Dialog
        open={saving}
        title="Save this view"
        onClose={() => setSaving(false)}
        actions={
          <>
            <Button onClick={() => setSaving(false)}>Cancel</Button>
            <Button
              kind="primary"
              disabled={!name.trim()}
              onClick={async () => {
                if (await act(() => savedViewsApi.save(name.trim(), here, shared))) setSaving(false)
              }}
            >
              Save view
            </Button>
          </>
        }
      >
        <label className="md-field">
          <span className="md-field-label">Name</span>
          <input
            className="md-input"
            value={name}
            maxLength={SAVED_VIEW_LIMITS.name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="mx-row">
          <input
            type="checkbox"
            className="md-check"
            checked={shared}
            onChange={(e) => setShared(e.target.checked)}
          />
          Share with everyone
        </label>
        <span className="md-meta">
          The filters, sort and columns are saved. People you share with see the same view, with
          only the items they are allowed to see.
        </span>
        {error ? <span className="md-field-error">{error}</span> : null}
      </Dialog>
    </span>
  )
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/** What a bulk change did, in a sentence or two. */
export function bulkSummary(result: BulkResult): string {
  const parts = [`Changed ${count(result.changed, 'item')}.`]
  if (result.unchanged > 0) parts.push(`${result.unchanged} already had that value.`)
  const forbidden = result.skipped.filter((s) => s.reason === 'forbidden')
  if (forbidden.length > 0) {
    parts.push(
      `Left alone, because you cannot change them: ${forbidden.map((s) => s.key).join(', ')}.`,
    )
  }
  const gone = result.skipped.length - forbidden.length
  if (gone > 0) parts.push(`${count(gone, 'item')} could not be found.`)
  return parts.join(' ')
}

export function BulkBar({
  ids,
  onDone,
  onClear,
}: {
  ids: string[]
  onDone: (summary: string) => void
  onClear: () => void
}) {
  const { people } = useAppData()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const apply = async (set: Parameters<typeof bulkApi.apply>[1]) => {
    setBusy(true)
    setError(null)
    try {
      onDone(bulkSummary(await bulkApi.apply(ids, set)))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mx-bulk" role="region" aria-label="Change the selected items" aria-busy={busy}>
      <span className="md-strong mx-tnum">{ids.length} selected</span>
      <select
        className="md-select mx-select-inline"
        aria-label="Set owner"
        value=""
        disabled={busy}
        onChange={(e) =>
          e.target.value &&
          void apply({ assigneeId: e.target.value === '-' ? null : e.target.value })
        }
      >
        <option value="">Set owner…</option>
        <option value="-">Nobody</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <select
        className="md-select mx-select-inline"
        aria-label="Set priority"
        value=""
        disabled={busy}
        onChange={(e) => e.target.value && void apply({ priority: Number(e.target.value) })}
      >
        <option value="">Set priority…</option>
        {PRIORITIES.map((p, i) => (
          <option key={p} value={i}>
            {p[0]?.toUpperCase() + p.slice(1)}
          </option>
        ))}
      </select>
      <label className="mx-row md-meta">
        Due
        <input
          type="date"
          className="md-input mx-select-inline"
          aria-label="Set due date"
          disabled={busy}
          onChange={(e) => e.target.value && void apply({ dueOn: e.target.value })}
        />
      </label>
      <form
        className="mx-row"
        onSubmit={(e) => {
          e.preventDefault()
          if (!label.trim()) return
          void apply({ addLabels: [label.trim()] }).then(() => setLabel(''))
        }}
      >
        <input
          className="md-input mx-select-inline mx-bulk-label"
          placeholder="Add a label"
          aria-label="Add a label"
          value={label}
          maxLength={40}
          disabled={busy}
          onChange={(e) => setLabel(e.target.value)}
        />
        <Button size="s" type="submit" disabled={busy || !label.trim()}>
          Add
        </Button>
      </form>
      <Button size="s" kind="ghost" onClick={onClear}>
        Clear selection
      </Button>
      {error ? <span className="md-field-error">{error}</span> : null}
    </div>
  )
}

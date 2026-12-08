/**
 * All items (specs/items-list.md, DRAFT): one list across every team, with the filters, the
 * sort and the page held in the address so a view can be bookmarked or pasted to a colleague.
 */
import { ChevronDown, ChevronLeft, ChevronRight, ClipboardPaste, Download, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  activeFilterCount,
  columnsOf,
  DEFAULT_LIST_COLUMNS,
  LIST_COLUMNS,
  VIEW_EXPORT_ROWS,
  type ListColumn,
  emptyItemFilters,
  FILTER_NONE,
  itemFiltersToQuery,
  MAX_FILTER_IDS,
  parseItemFilters,
  PRIORITIES,
  type ItemFilters,
  type ItemSort,
  type StageType,
} from '@wm/shared'
import {
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  Label,
  PriorityTag,
  SplitBar,
  StatusTag,
} from '../design/components'
import { listApi, type CoreItem, type CoreTeam, type ListField } from './core-api'
import { BulkBar, ViewsMenu } from './list-tools'
import { FieldValue } from './fields'
import { nameOf, useAppData, useLoad } from './data'
import { hrefFor } from './routes'
import { isOverdue, ItemDetail, shortDate } from './work'

const PRIORITY_NAME: Record<string, string> = {
  none: 'No priority',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
}

/** True while the person is typing somewhere, so single-key shortcuts stay out of the way. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.closest !== 'function') return false
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"], dialog'))
}

interface Option {
  value: string
  label: string
  /** Left out when the number is not known. */
  count?: number | undefined
}

/** A filter button that opens a list of options to tick, each with how many items it has. */
function FilterMenu({
  label,
  options,
  picked,
  onChange,
  open,
  onOpen,
  tone,
  end,
  resetLabel,
}: {
  label: string
  options: Option[]
  picked: readonly string[]
  onChange: (next: string[]) => void
  open: boolean
  onOpen: (open: boolean) => void
  /** "cf" marks a team or library field. */
  tone?: 'cf' | undefined
  /** Wording of the reset row, and no count on the button: for menus that are not filters. */
  resetLabel?: string | undefined
  /** Opens towards the left, for buttons near the right edge. */
  end?: boolean | undefined
}) {
  const [find, setFind] = useState('')
  const shown = options.filter((o) => o.label.toLowerCase().includes(find.trim().toLowerCase()))
  const toggle = (value: string) =>
    onChange(picked.includes(value) ? picked.filter((v) => v !== value) : [...picked, value])
  return (
    <span
      className={`mx-filter${tone === 'cf' ? ' mx-filter-cf' : ''}${end ? ' mx-filter-end' : ''}`}
    >
      <button
        type="button"
        className={
          picked.length > 0 && !resetLabel ? 'mx-filter-btn mx-filter-on' : 'mx-filter-btn'
        }
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => {
          setFind('')
          onOpen(!open)
        }}
      >
        {label}
        {picked.length > 0 && !resetLabel ? (
          <span className="mx-filter-n">{picked.length}</span>
        ) : null}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="md-menu mx-filter-pop" role="group" aria-label={`${label} filter`}>
          {options.length > 7 ? (
            <input
              className="md-input mx-filter-find"
              placeholder="Search…"
              aria-label={`Search ${label.toLowerCase()}`}
              value={find}
              autoFocus
              onChange={(e) => setFind(e.target.value)}
            />
          ) : null}
          <div className="mx-filter-list">
            {shown.map((o) => (
              <label key={o.value} className="md-menu-item mx-filter-item">
                <span className="mx-filter-name">
                  <input
                    type="checkbox"
                    className="md-check"
                    checked={picked.includes(o.value)}
                    onChange={() => toggle(o.value)}
                  />
                  <span className="mx-clip">{o.label}</span>
                </span>
                {o.count === undefined ? null : <span className="md-meta mx-tnum">{o.count}</span>}
              </label>
            ))}
            {shown.length === 0 ? <span className="mx-palette-empty">Nothing matches.</span> : null}
          </div>
          {picked.length > 0 ? (
            <button type="button" className="md-menu-item" onClick={() => onChange([])}>
              {resetLabel ?? `Clear ${label.toLowerCase()}`}
            </button>
          ) : null}
        </div>
      ) : null}
    </span>
  )
}

/** A filter button whose pop-up holds anything: dates, yes/no choices. */
function FilterPanel({
  label,
  count,
  open,
  onOpen,
  children,
  tone,
  end,
}: {
  label: string
  count: number
  open: boolean
  onOpen: (open: boolean) => void
  children: ReactNode
  tone?: 'cf' | undefined
  /** Opens towards the left, for buttons near the right edge. */
  end?: boolean | undefined
}) {
  return (
    <span
      className={`mx-filter${tone === 'cf' ? ' mx-filter-cf' : ''}${end ? ' mx-filter-end' : ''}`}
    >
      <button
        type="button"
        className={count > 0 ? 'mx-filter-btn mx-filter-on' : 'mx-filter-btn'}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => onOpen(!open)}
      >
        {label}
        {count > 0 ? <span className="mx-filter-n">{count}</span> : null}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="md-menu mx-filter-pop mx-filter-form" role="group" aria-label={label}>
          {children}
        </div>
      ) : null}
    </span>
  )
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <label className="md-field">
      <span className="md-field-label">{label}</span>
      <select className="md-select" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function DateRange({
  label,
  from,
  to,
  onChange,
  type = 'date',
}: {
  label: string
  from: string
  to: string
  onChange: (from: string, to: string) => void
  type?: 'date' | 'number'
}) {
  return (
    <div className="md-field">
      <span className="md-field-label">{label}</span>
      <span className="mx-date-range">
        <input
          type={type}
          className="md-input"
          aria-label={`${label}: from`}
          value={from}
          onChange={(e) => onChange(e.target.value, to)}
        />
        <span className="md-meta">to</span>
        <input
          type={type}
          className="md-input"
          aria-label={`${label}: to`}
          value={to}
          onChange={(e) => onChange(from, e.target.value)}
        />
      </span>
    </div>
  )
}

/** A text box that filters when the person presses Enter or leaves it. */
function TextFilter({
  label,
  value,
  onApply,
}: {
  label: string
  value: string
  onApply: (value: string) => void
}) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <label className="md-field">
      <span className="md-field-label">{label} contains</span>
      <input
        className="md-input"
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() !== value && onApply(text.trim())}
        onKeyDown={(e) => e.key === 'Enter' && onApply(text.trim())}
      />
    </label>
  )
}

const KEY_IN_TEXT = /[A-Za-z]{2,6}-\d+/g

/** Which filter is open: a built-in one, `cf.<key>` for a field, or `cols`. */
type MenuName = string | null

export function ItemsPage({ query }: { query: string }) {
  const { teams, people, everyone, projects, refresh } = useAppData()
  const filters = useMemo(() => parseItemFilters(query), [query])
  const canonical = itemFiltersToQuery(filters)
  const loaded = useLoad(() => listApi.items(canonical), canonical)
  const [menu, setMenu] = useState<MenuName>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [search, setSearch] = useState(filters.q)
  const [pasting, setPasting] = useState(false)
  const [pasted, setPasted] = useState('')
  /** Items ticked for a bulk change. */
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [note, setNote] = useState<string | null>(null)
  /** After a page turn made with j or k, which end of the new page to land on. */
  const landOn = useRef<'first' | 'last' | null>(null)

  const go = (patch: Partial<ItemFilters>) => {
    const next = { ...filters, page: 1, ...patch }
    window.location.hash = hrefFor({ page: 'items', query: itemFiltersToQuery(next) })
  }

  // A different view starts with nothing ticked.
  useEffect(() => {
    setChecked(new Set())
    setNote(null)
  }, [canonical])

  // The search box follows the address (back button, a pasted link) and writes to it after a pause.
  useEffect(() => setSearch(filters.q), [filters.q])
  useEffect(() => {
    if (search.trim() === filters.q) return
    const timer = setTimeout(() => go({ q: search.trim() }), 300)
    return () => clearTimeout(timer)
  }, [search])

  // Clicking away or pressing Escape closes whichever filter is open.
  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.mx-filter')) setMenu(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menu])

  const data = loaded.data
  const items = data?.items ?? []
  const index = selected ? items.findIndex((i) => i.id === selected) : -1
  const position = data && index >= 0 ? (data.page - 1) * data.pageSize + index + 1 : 0

  const step = (by: 1 | -1) => {
    if (!data || items.length === 0) return
    const at = index + by
    if (index < 0) return setSelected(items[by === 1 ? 0 : items.length - 1]?.id ?? null)
    if (at >= 0 && at < items.length) return setSelected(items[at]?.id ?? null)
    const page = data.page + by
    if (page < 1 || page > data.pages) return
    landOn.current = by === 1 ? 'first' : 'last'
    go({ page })
  }

  useEffect(() => {
    if (!landOn.current || items.length === 0) return
    setSelected(items[landOn.current === 'first' ? 0 : items.length - 1]?.id ?? null)
    landOn.current = null
  }, [data])

  // j and k walk the list; the open item follows.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return
      if (e.key === 'j' || e.key === 'k') {
        e.preventDefault()
        step(e.key === 'j' ? 1 : -1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    if (!selected) return
    document.querySelector(`[data-item-row="${selected}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [selected])

  const facets = data?.facets
  const withCount = (kind: 'team' | 'owner' | 'priority' | 'project' | 'label') => {
    const bag = facets?.[kind] ?? {}
    return (value: string, label: string): Option => ({ value, label, count: bag[value] ?? 0 })
  }
  /** Options nobody has are left out unless they are ticked. */
  const used = (options: Option[], picked: readonly string[]) =>
    options.filter((o) => (o.count ?? 0) > 0 || picked.includes(o.value))
  const teamOptions = teams.map((t) => withCount('team')(t.id, t.name))
  const ownerOptions = used(
    [
      withCount('owner')(FILTER_NONE, 'No owner'),
      // Placeholders too: imported items are owned by them. Only names with items are shown.
      ...everyone.map((p) => withCount('owner')(p.id, p.name)),
    ],
    filters.owner,
  )
  const priorityOptions = [...PRIORITIES]
    .reverse()
    .map((p) => withCount('priority')(p, PRIORITY_NAME[p] ?? p))
  const projectOptions = [
    withCount('project')(FILTER_NONE, 'No project'),
    ...projects.map((p) => withCount('project')(p.id, p.name)),
  ]
  const labelOptions = used(
    [...new Set([...Object.keys(facets?.label ?? {}), ...filters.label])]
      .sort()
      .map((l) => withCount('label')(l, l)),
    filters.label,
  )

  const dueCount = (filters.due ? 1 : 0) + (filters.dueFrom ? 1 : 0) + (filters.dueTo ? 1 : 0)
  const moreCount =
    (filters.files ? 1 : 0) +
    (filters.comments ? 1 : 0) +
    (filters.waiting ? 1 : 0) +
    (filters.stale ? 1 : 0) +
    (filters.createdFrom ? 1 : 0) +
    (filters.createdTo ? 1 : 0)
  const active = activeFilterCount(filters)
  const opener = (name: string) => ({
    open: menu === name,
    onOpen: (open: boolean) => setMenu(open ? name : null),
  })

  const fields = data?.fields ?? []
  const setCf = (key: string, values: string[]) => {
    const cf = { ...filters.cf }
    if (values.some(Boolean)) cf[key] = values
    else delete cf[key]
    go({ cf })
  }
  /** The filter control a field gets depends on its type. */
  const fieldFilter = (field: ListField) => {
    const picked = filters.cf[field.key] ?? []
    const name = `cf.${field.key}`
    const on = picked.some(Boolean) ? 1 : 0
    if (field.type === 'pick_one' || field.type === 'pick_many' || field.type === 'person') {
      const bag = data?.fieldFacets[field.key] ?? {}
      const options: Option[] =
        field.type === 'person'
          ? people
              .filter((p) => (bag[p.id] ?? 0) > 0 || picked.includes(p.id))
              .map((p) => ({ value: p.id, label: p.name, count: bag[p.id] ?? 0 }))
          : field.options.map((o) => ({ value: o, label: o, count: bag[o] ?? 0 }))
      return (
        <FilterMenu
          key={field.key}
          tone="cf"
          label={field.label}
          options={[...options, { value: FILTER_NONE, label: 'No value' }]}
          picked={picked}
          onChange={(values) => setCf(field.key, values)}
          {...opener(name)}
        />
      )
    }
    if (field.type === 'number' || field.type === 'date') {
      return (
        <FilterPanel key={field.key} tone="cf" label={field.label} count={on} {...opener(name)}>
          <DateRange
            type={field.type}
            label={`${field.label} between`}
            from={picked[0] ?? ''}
            to={picked[1] ?? ''}
            onChange={(from, to) => setCf(field.key, [from, to])}
          />
        </FilterPanel>
      )
    }
    return (
      <FilterPanel key={field.key} tone="cf" label={field.label} count={on} {...opener(name)}>
        <TextFilter
          label={field.label}
          value={picked[0] ?? ''}
          onApply={(value) => {
            setMenu(null)
            setCf(field.key, [value])
          }}
        />
      </FilterPanel>
    )
  }
  const shown = columnsOf(filters)
  const BUILT_IN: Record<
    ListColumn,
    {
      label: string
      sort?: ItemSort
      numeric?: boolean
      cell: (item: CoreItem, team: CoreTeam | undefined) => ReactNode
    }
  > = {
    team: { label: 'Team', sort: 'team', cell: (item, team) => team?.name ?? item.teamId },
    stage: {
      label: 'Stage',
      cell: (item, team) => (
        <StatusTag
          type={item.stageType}
          name={team?.stages.find((s) => s.key === item.stageKey)?.name}
        />
      ),
    },
    owner: {
      label: 'Owner',
      sort: 'owner',
      cell: (item) => nameOf(people, item.assigneeId) ?? '—',
    },
    priority: {
      label: 'Priority',
      sort: 'priority',
      cell: (item) => (item.priority === 'none' ? '—' : <PriorityTag priority={item.priority} />),
    },
    due: {
      label: 'Due',
      sort: 'due',
      numeric: true,
      cell: (item) => (
        <span className={isOverdue(item) ? 'md-field-error' : undefined}>
          {shortDate(item.dueOn) || '—'}
        </span>
      ),
    },
    updated: {
      label: 'Updated',
      sort: 'updated',
      numeric: true,
      cell: (item) => <span className="md-meta">{shortDate(item.updatedAt.slice(0, 10))}</span>,
    },
    project: {
      label: 'Project',
      cell: (item) => projects.find((p) => p.id === item.projectId)?.name ?? '—',
    },
    labels: {
      label: 'Labels',
      cell: (item) =>
        item.labels.length > 0 ? (
          <span className="mx-cf-chips">
            {item.labels.map((l) => (
              <Label key={l}>{l}</Label>
            ))}
          </span>
        ) : (
          '—'
        ),
    },
    estimate: {
      label: 'Estimate',
      numeric: true,
      cell: (item) => <span className="mx-tnum">{item.estimate ?? '—'}</span>,
    },
  }
  const columnOptions: Option[] = [
    ...LIST_COLUMNS.map((c) => ({ value: c as string, label: BUILT_IN[c].label })),
    ...fields.map((f) => ({ value: `cf.${f.key}`, label: f.label })),
  ]
  /** Columns keep the menu's order; the default set is left out of the address. */
  const setColumns = (picked: string[]) => {
    const ordered = columnOptions.map((o) => o.value).filter((v) => picked.includes(v))
    const isDefault = ordered.join() === DEFAULT_LIST_COLUMNS.join()
    go({ cols: isDefault ? [] : ordered, page: filters.page })
  }
  const fieldOf = (col: string) => fields.find((f) => `cf.${f.key}` === col)
  const pageIds = items.map((i) => i.id)
  const allChecked = pageIds.length > 0 && pageIds.every((id) => checked.has(id))
  const toggleChecked = (id: string) =>
    setChecked((old) => {
      const next = new Set(old)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const exportCsv = async () => {
    setNote(null)
    try {
      const { total } = await listApi.exportCsv(canonical)
      setNote(
        total > VIEW_EXPORT_ROWS
          ? `The file holds the first ${VIEW_EXPORT_ROWS} of ${total} items. Narrow the filters to get the rest.`
          : `Downloaded ${total} ${total === 1 ? 'item' : 'items'} as a CSV file.`,
      )
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    }
  }

  const head = (key: ItemSort, label: string, numeric = false) => (
    <th
      key={key}
      scope="col"
      className={numeric ? 'mx-num' : undefined}
      aria-sort={
        filters.sort === key ? (filters.dir === 'asc' ? 'ascending' : 'descending') : 'none'
      }
    >
      <button
        type="button"
        className="mx-th-btn"
        onClick={() =>
          go({
            sort: key,
            dir: filters.sort === key && filters.dir === 'asc' ? 'desc' : 'asc',
          })
        }
      >
        {label}
        {filters.sort === key ? (filters.dir === 'asc' ? ' ▲' : ' ▼') : ''}
      </button>
    </th>
  )

  const pastedKeys = [...new Set((pasted.match(KEY_IN_TEXT) ?? []).map((k) => k.toUpperCase()))]

  return (
    <div className="mx-page mx-page-wide">
      <header className="mx-page-head">
        <p className="md-eyebrow">Every team you can see</p>
        <h1 className="md-h1">All items</h1>
        <SplitBar
          counts={data?.strip ?? { waiting: 0, doing: 0, review: 0, done: 0 }}
          selected={filters.stage}
          onToggle={(type: StageType) =>
            go({
              stage: filters.stage.includes(type)
                ? filters.stage.filter((s) => s !== type)
                : [...filters.stage, type],
            })
          }
        />
      </header>

      <div className="mx-filter-bar">
        <span className="mx-list-search">
          <input
            id="mx-list-search"
            className="md-input"
            type="search"
            placeholder="Search key, title or description"
            aria-label="Search items"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (e.target as HTMLInputElement).blur()}
          />
          <kbd className="mx-kbd mx-list-kbd">/</kbd>
        </span>
        <FilterMenu
          label="Team"
          options={teamOptions}
          picked={filters.team}
          onChange={(team) => go({ team })}
          {...opener('team')}
        />
        <FilterMenu
          label="Owner"
          options={ownerOptions}
          picked={filters.owner}
          onChange={(owner) => go({ owner })}
          {...opener('owner')}
        />
        <FilterMenu
          label="Priority"
          options={priorityOptions}
          picked={filters.priority}
          onChange={(priority) => go({ priority: priority as ItemFilters['priority'] })}
          {...opener('priority')}
        />
        <FilterMenu
          label="Project"
          options={projectOptions}
          picked={filters.project}
          onChange={(project) => go({ project })}
          {...opener('project')}
        />
        <FilterMenu
          label="Label"
          options={labelOptions}
          picked={filters.label}
          onChange={(label) => go({ label })}
          {...opener('label')}
        />
        <FilterPanel label="Due" count={dueCount} end {...opener('due')}>
          <Choice
            label="Due"
            value={filters.due}
            onChange={(due) => go({ due })}
            options={[
              { value: '', label: 'Any time' },
              { value: 'overdue', label: 'Overdue' },
              { value: 'week', label: 'In the next 7 days' },
              { value: 'none', label: 'No due date' },
            ]}
          />
          <DateRange
            label="Due between"
            from={filters.dueFrom}
            to={filters.dueTo}
            onChange={(dueFrom, dueTo) => go({ dueFrom, dueTo })}
          />
        </FilterPanel>
        <FilterPanel label="More" count={moreCount} end {...opener('more')}>
          <Choice
            label="Files"
            value={filters.files}
            onChange={(files) => go({ files })}
            options={[
              { value: '', label: 'Any' },
              { value: 'yes', label: 'Has files' },
              { value: 'no', label: 'No files' },
            ]}
          />
          <Choice
            label="Comments"
            value={filters.comments}
            onChange={(comments) => go({ comments })}
            options={[
              { value: '', label: 'Any' },
              { value: 'yes', label: 'Has comments' },
              { value: 'no', label: 'No comments' },
            ]}
          />
          <Choice
            label="Waiting"
            value={filters.waiting}
            onChange={(waiting) => go({ waiting })}
            options={[
              { value: '', label: 'Any' },
              { value: 'me', label: 'Waiting on me' },
              { value: 'any', label: 'Waiting on anyone' },
            ]}
          />
          <label className="mx-row">
            <input
              type="checkbox"
              className="md-check"
              checked={filters.stale}
              onChange={(e) => go({ stale: e.target.checked })}
            />
            Status not confirmed in 7 days
          </label>
          <DateRange
            label="Created between"
            from={filters.createdFrom}
            to={filters.createdTo}
            onChange={(createdFrom, createdTo) => go({ createdFrom, createdTo })}
          />
        </FilterPanel>
        <button
          type="button"
          className={filters.ids.length > 0 ? 'mx-filter-btn mx-filter-on' : 'mx-filter-btn'}
          onClick={() => {
            setPasted(filters.ids.join('\n'))
            setPasting(true)
          }}
        >
          <ClipboardPaste size={14} aria-hidden="true" />
          Paste keys
          {filters.ids.length > 0 ? (
            <span className="mx-filter-n">{filters.ids.length}</span>
          ) : null}
        </button>
        {active > 0 ? (
          <button
            type="button"
            className="md-btn md-btn-ghost md-btn-s"
            onClick={() => {
              setSearch('')
              go({ ...emptyItemFilters(), sort: filters.sort, dir: filters.dir })
            }}
          >
            <X size={14} aria-hidden="true" />
            Clear {active} {active === 1 ? 'filter' : 'filters'}
          </button>
        ) : null}
      </div>

      {fields.length > 0 ? (
        <div className="mx-filter-bar" aria-label="Field filters">
          <span className="mx-cf-tag">Fields</span>
          {fields.map(fieldFilter)}
        </div>
      ) : null}

      <div className="mx-toolbar">
        <span className="md-meta mx-tnum">
          {data && data.total > 0
            ? `${(data.page - 1) * data.pageSize + 1} to ${Math.min(data.page * data.pageSize, data.total)} of ${data.total}`
            : ''}
        </span>
        <span className="mx-row">
          <ViewsMenu query={canonical} {...opener('views')} />
          <FilterMenu
            label="Columns"
            end
            options={columnOptions}
            resetLabel="Back to the usual columns"
            picked={[...shown]}
            onChange={setColumns}
            {...opener('cols')}
          />
          <button
            type="button"
            className={filters.dense ? 'mx-filter-btn mx-filter-on' : 'mx-filter-btn'}
            aria-pressed={filters.dense}
            onClick={() => go({ dense: !filters.dense, page: filters.page })}
          >
            Compact
          </button>
          <button
            type="button"
            className="mx-filter-btn"
            disabled={!data || data.total === 0}
            onClick={() => void exportCsv()}
          >
            <Download size={14} aria-hidden="true" />
            Export CSV
          </button>
        </span>
      </div>

      {note ? <Banner title="Done.">{note}</Banner> : null}

      {filters.status.length > 0 || filters.kind.length > 0 ? (
        // Filters that arrive from a dashboard: shown, and removable, so the list never
        // looks unfiltered when it is not.
        <div className="mx-row" aria-label="Filters from a dashboard">
          {filters.status.map((value) => (
            <button
              key={`s:${value}`}
              type="button"
              className="mx-filter-btn mx-filter-on"
              onClick={() => go({ status: filters.status.filter((v) => v !== value) })}
            >
              Stage: {value} ×
            </button>
          ))}
          {filters.kind.map((value) => (
            <button
              key={`k:${value}`}
              type="button"
              className="mx-filter-btn mx-filter-on"
              onClick={() => go({ kind: filters.kind.filter((v) => v !== value) })}
            >
              Kind: {value} ×
            </button>
          ))}
        </div>
      ) : null}
      {data && data.missingIds.length > 0 ? (
        <Banner title={`${data.missingIds.length} not found.`}>
          <span className="mx-mono">{data.missingIds.join(', ')}</span>. Either the key is wrong or
          the item is in a team you cannot see.
        </Banner>
      ) : null}

      {loaded.error ? (
        <Card>
          <EmptyState title="Something went wrong" text={loaded.error} />
        </Card>
      ) : !data ? (
        <span className="md-meta">Loading…</span>
      ) : data.total === 0 ? (
        <Card>
          <EmptyState
            title="No items match"
            text={
              active > 0
                ? 'Loosen or clear the filters to see more.'
                : 'Nothing has been created yet.'
            }
          />
        </Card>
      ) : (
        <>
          <div className="mx-table-wrap">
            <table className={`mx-table mx-items-table${filters.dense ? ' mx-table-dense' : ''}`}>
              <thead>
                <tr>
                  <th scope="col" className="mx-check-col">
                    <input
                      type="checkbox"
                      className="md-check"
                      aria-label="Select every item on this page"
                      checked={allChecked}
                      onChange={() =>
                        setChecked((old) => {
                          const next = new Set(old)
                          for (const id of pageIds) {
                            if (allChecked) next.delete(id)
                            else next.add(id)
                          }
                          return next
                        })
                      }
                    />
                  </th>
                  {head('key', 'Key')}
                  {head('title', 'Title')}
                  {shown.map((col) => {
                    const builtIn = BUILT_IN[col as ListColumn]
                    if (builtIn) {
                      return builtIn.sort ? (
                        head(builtIn.sort, builtIn.label, builtIn.numeric)
                      ) : (
                        <th
                          key={col}
                          scope="col"
                          className={builtIn.numeric ? 'mx-num' : undefined}
                        >
                          {builtIn.label}
                        </th>
                      )
                    }
                    const f = fieldOf(col)
                    return f ? (
                      <th
                        key={col}
                        scope="col"
                        className={f.type === 'number' ? 'mx-num' : undefined}
                      >
                        <span className="mx-cf-col">{f.label}</span>
                      </th>
                    ) : null
                  })}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const team = teams.find((t) => t.id === item.teamId)
                  return (
                    <tr
                      key={item.id}
                      data-item-row={item.id}
                      onClick={() => setSelected(item.id)}
                      className={selected === item.id ? 'mx-row-selected' : undefined}
                    >
                      <td className="mx-check-col" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          className="md-check"
                          aria-label={`Select ${item.key}`}
                          checked={checked.has(item.id)}
                          onChange={() => toggleChecked(item.id)}
                        />
                      </td>
                      <td className="mx-mono md-meta">{item.key}</td>
                      <td>
                        <button
                          type="button"
                          className="mx-link-btn"
                          onClick={() => setSelected(item.id)}
                        >
                          {item.title}
                        </button>
                      </td>
                      {shown.map((col) => {
                        const builtIn = BUILT_IN[col as ListColumn]
                        if (builtIn) {
                          return (
                            <td key={col} className={builtIn.numeric ? 'mx-num' : undefined}>
                              {builtIn.cell(item, team)}
                            </td>
                          )
                        }
                        const f = fieldOf(col)
                        return f ? (
                          <td key={col} className={f.type === 'number' ? 'mx-num' : undefined}>
                            <FieldValue field={f} value={item.fields[f.key]} people={people} />
                          </td>
                        ) : null
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="mx-toolbar">
            <span className="md-meta">
              {data.total} {data.total === 1 ? 'item' : 'items'} ·{' '}
              <kbd className="mx-key-hint">j</kbd> <kbd className="mx-key-hint">k</kbd> to move
              through them
            </span>
            {data.pages > 1 ? (
              <span className="mx-row">
                <Button
                  size="s"
                  disabled={data.page <= 1}
                  onClick={() => go({ page: data.page - 1 })}
                >
                  Previous
                </Button>
                <span className="md-meta mx-tnum">
                  Page {data.page} of {data.pages}
                </span>
                <Button
                  size="s"
                  disabled={data.page >= data.pages}
                  onClick={() => go({ page: data.page + 1 })}
                >
                  Next
                </Button>
              </span>
            ) : null}
          </div>
        </>
      )}

      {checked.size > 0 ? (
        <BulkBar
          ids={[...checked]}
          onClear={() => setChecked(new Set())}
          onDone={(summary) => {
            setNote(summary)
            setChecked(new Set())
            loaded.reload()
            refresh()
          }}
        />
      ) : null}

      {selected ? (
        <aside className="mx-panel" aria-label="Item details">
          {data && position > 0 ? (
            <div className="mx-panel-nav">
              <IconButton
                label="Previous item (k)"
                disabled={position <= 1}
                onClick={() => step(-1)}
              >
                <ChevronLeft size={16} />
              </IconButton>
              <span className="md-meta mx-tnum" aria-live="polite">
                {position} of {data.total}
              </span>
              <IconButton
                label="Next item (j)"
                disabled={position >= data.total}
                onClick={() => step(1)}
              >
                <ChevronRight size={16} />
              </IconButton>
            </div>
          ) : null}
          <ItemDetail
            itemId={selected}
            onClose={() => setSelected(null)}
            onChanged={() => {
              loaded.reload()
              refresh()
            }}
          />
        </aside>
      ) : null}

      <Dialog
        open={pasting}
        title="Paste item keys"
        onClose={() => setPasting(false)}
        actions={
          <>
            <Button onClick={() => setPasting(false)}>Cancel</Button>
            {filters.ids.length > 0 ? (
              <Button
                onClick={() => {
                  setPasting(false)
                  go({ ids: [] })
                }}
              >
                Remove this filter
              </Button>
            ) : null}
            <Button
              kind="primary"
              disabled={pastedKeys.length === 0}
              onClick={() => {
                setPasting(false)
                go({ ids: pastedKeys.slice(0, MAX_FILTER_IDS) })
              }}
            >
              Show {pastedKeys.length} {pastedKeys.length === 1 ? 'item' : 'items'}
            </Button>
          </>
        }
      >
        <label className="md-field">
          <span className="md-field-label">
            Paste from an email, a sheet or a chat. Anything that looks like a key is picked out.
          </span>
          <textarea
            className="md-textarea mx-paste"
            rows={6}
            value={pasted}
            placeholder="DATA-12, WEB-7&#10;OPS-3"
            onChange={(e) => setPasted(e.target.value)}
          />
        </label>
        <span className="md-meta">
          {pastedKeys.length} {pastedKeys.length === 1 ? 'key' : 'keys'} found
          {pastedKeys.length > MAX_FILTER_IDS ? `; only the first ${MAX_FILTER_IDS} are used` : ''}
        </span>
      </Dialog>
    </div>
  )
}

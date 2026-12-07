/**
 * Team and library fields on an item: typed editors for the detail panel and a read-only
 * rendering for tables. They wear their own colour so they read as "this team's fields".
 */
import { useState, type ReactNode } from 'react'
import { shortUrl, type FieldType } from '@wm/shared'
import { coreApi, fieldsApi, type CoreItem, type Person } from './core-api'
import { nameOf, useAppData, useLoad } from './data'

interface FieldLike {
  key: string
  label: string
  type: FieldType
  options: string[]
}

const dayMonth = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** A link shown by its site and the end of its path; the full address is the tooltip. */
export function ShortLink({ url, max = 34 }: { url: string; max?: number }) {
  // Only web addresses become links. Anything else (an imported note in a link field) is text.
  if (!/^https?:\/\/\S+$/i.test(url.trim()))
    return (
      <span className="mx-cf-text" title={url}>
        {url}
      </span>
    )
  return (
    <a
      className="mx-cf-link"
      href={url}
      target="_blank"
      rel="noreferrer"
      title={url}
      onClick={(e) => e.stopPropagation()}
    >
      {shortUrl(url, max)}
    </a>
  )
}

/** One field value, read-only. */
export function FieldValue({
  field,
  value,
  people,
}: {
  field: FieldLike
  value: unknown
  people: Person[]
}) {
  if (value === null || value === undefined || value === '') return <>—</>
  switch (field.type) {
    case 'link':
      return <ShortLink url={String(value)} />
    case 'pick_one':
      return <span className="mx-cf-chip">{String(value)}</span>
    case 'pick_many':
      return Array.isArray(value) && value.length > 0 ? (
        <span className="mx-cf-chips">
          {value.map((v) => (
            <span key={String(v)} className="mx-cf-chip">
              {String(v)}
            </span>
          ))}
        </span>
      ) : (
        <>—</>
      )
    case 'person':
      return <>{nameOf(people, String(value))}</>
    case 'date':
      return <>{dayMonth(String(value))}</>
    case 'number':
      return <span className="mx-tnum">{String(value)}</span>
    default:
      return (
        <span className="mx-cf-text" title={String(value)}>
          {String(value)}
        </span>
      )
  }
}

function Editor({
  field,
  value,
  people,
  save,
}: {
  field: FieldLike
  value: unknown
  people: Person[]
  save: (value: unknown) => void
}) {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  const onBlurText = (raw: string) => raw !== text && save(raw.trim() === '' ? null : raw.trim())
  switch (field.type) {
    case 'long_text':
      return (
        <textarea
          className="md-textarea"
          aria-label={field.label}
          defaultValue={text}
          key={text}
          maxLength={5000}
          onBlur={(e) => onBlurText(e.currentTarget.value)}
        />
      )
    case 'number':
      return (
        <input
          className="md-input"
          type="number"
          aria-label={field.label}
          defaultValue={text}
          key={text}
          onBlur={(e) => {
            const raw = e.currentTarget.value
            if (raw !== text) save(raw === '' ? null : Number(raw))
          }}
        />
      )
    case 'date':
      return (
        <input
          className="md-input"
          type="date"
          aria-label={field.label}
          defaultValue={text}
          key={text}
          onBlur={(e) => e.currentTarget.value !== text && save(e.currentTarget.value || null)}
        />
      )
    case 'pick_one':
      return (
        <select
          className="md-select"
          aria-label={field.label}
          value={text}
          onChange={(e) => save(e.target.value || null)}
        >
          <option value="">—</option>
          {field.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      )
    case 'pick_many': {
      const have = Array.isArray(value) ? value.map(String) : []
      return (
        <span className="mx-cf-chips" role="group" aria-label={field.label}>
          {field.options.map((o) => (
            <button
              key={o}
              type="button"
              aria-pressed={have.includes(o)}
              className="mx-cf-chip mx-cf-pick"
              onClick={() => save(have.includes(o) ? have.filter((v) => v !== o) : [...have, o])}
            >
              {o}
            </button>
          ))}
        </span>
      )
    }
    case 'person':
      return (
        <select
          className="md-select"
          aria-label={field.label}
          value={text}
          onChange={(e) => save(e.target.value || null)}
        >
          <option value="">Nobody</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )
    case 'link':
      return (
        <>
          <input
            className="md-input"
            type="url"
            placeholder="https://"
            aria-label={field.label}
            defaultValue={text}
            key={text}
            onBlur={(e) => onBlurText(e.currentTarget.value)}
          />
          {text ? <ShortLink url={text} max={44} /> : null}
        </>
      )
    default:
      return (
        <input
          className="md-input"
          aria-label={field.label}
          defaultValue={text}
          key={text}
          maxLength={200}
          onBlur={(e) => onBlurText(e.currentTarget.value)}
        />
      )
  }
}

/** Rows for the item's property list: one per field its team has switched on. */
export function ItemFields({
  item,
  run,
}: {
  item: CoreItem
  run: (fn: () => Promise<unknown>) => Promise<void>
}) {
  const { people } = useAppData()
  const loaded = useLoad(() => coreApi.fields(item.teamId), `fields:${item.teamId}`)
  const [open, setOpen] = useState(true)
  const fields = (loaded.data ?? []).filter((f) => f.enabled)
  if (fields.length === 0) return null
  const filled = fields.filter((f) => {
    const v = item.fields[f.key]
    return !(v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0))
  }).length
  return (
    <>
      <dt className="mx-cf-head-row">
        <button
          type="button"
          className="mx-cf-toggle"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="mx-cf-tag">Fields</span>
        </button>
      </dt>
      <dd className="md-meta">
        {filled} of {fields.length} filled in
      </dd>
      {open
        ? fields.map((field) => (
            <FieldRow key={field.key} label={field.label}>
              <Editor
                field={field}
                value={item.fields[field.key]}
                people={people}
                save={(value) => void run(() => fieldsApi.set(item.id, { [field.key]: value }))}
              />
            </FieldRow>
          ))
        : null}
    </>
  )
}

function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="mx-cf-label">{label}</dt>
      <dd>{children}</dd>
    </>
  )
}

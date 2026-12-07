/**
 * An item's Activity tab (specs/data-model.md rule 30): who changed what, with the old value
 * struck through and the new one beside it.
 */
import type { ReactNode } from 'react'
import { ageLabel, PRIORITIES, type FieldType } from '@wm/shared'
import { Avatar } from '../design/components'
import { activityApi, type ActivityEntry } from './core-api'
import { nameOf, useAppData, useLoad } from './data'
import { ShortLink } from './fields'

const FIELD_LABEL: Record<string, string> = {
  title: 'Title',
  description: 'Description',
  owner: 'Owner',
  priority: 'Priority',
  due: 'Due date',
  estimate: 'Estimate',
  labels: 'Labels',
  project: 'Project',
  milestone: 'Milestone',
  next_step: 'Next step',
  waiting_on: 'Waiting on',
}

const MOVE_NOTE: Record<string, string> = {
  forced: 'Moved past unmet requirements',
  reopen: 'Reopened',
  automatic: 'Moved automatically',
}

const dayMonth = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
const exact = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

export function ActivityPanel({ itemId }: { itemId: string }) {
  const { people, projects } = useAppData()
  const loaded = useLoad(() => activityApi.list(itemId), `activity:${itemId}`)
  if (loaded.error) return <p className="md-field-error">{loaded.error}</p>
  if (!loaded.data) return <p className="md-meta">Loading…</p>
  const { entries, total, milestones } = loaded.data

  /** One side of a change, written the way the item itself shows it. */
  const show = (entry: ActivityEntry, value: unknown): ReactNode => {
    if (value === null || value === undefined || value === '') return null
    const type: FieldType | undefined = entry.type
    const field = entry.field ?? ''
    // Imported history is the other tool's own text: shown as written, shortened when long.
    if (entry.imported) {
      const text = String(value)
      return text.length > 280 ? (
        <span title={text.slice(0, 2000)}>{text.slice(0, 280)}…</span>
      ) : (
        text
      )
    }
    if (field === 'owner' || field === 'waiting_on' || type === 'person')
      return nameOf(people, String(value))
    if (field === 'priority') {
      const name = PRIORITIES[Number(value)] ?? 'none'
      return name[0]?.toUpperCase() + name.slice(1)
    }
    if (field === 'due' || type === 'date') return dayMonth(String(value))
    if (field === 'project') return projects.find((p) => p.id === value)?.name ?? String(value)
    if (field === 'milestone') return milestones[String(value)] ?? 'a removed milestone'
    if (type === 'link') return <ShortLink url={String(value)} />
    if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : null
    return String(value)
  }

  const change = (before: ReactNode, after: ReactNode) => (
    <span className="mx-change">
      {before === null ? (
        <span className="mx-change-none">empty</span>
      ) : (
        <del className="mx-change-was">{before}</del>
      )}
      <span aria-hidden="true">→</span>
      {after === null ? (
        <span className="mx-change-none">empty</span>
      ) : (
        <ins className="mx-change-now">{after}</ins>
      )}
    </span>
  )

  return (
    <section className="mx-stack" aria-label="Activity">
      <ol className="mx-activity">
        {entries.map((entry) => {
          const who = nameOf(people, entry.actorId) ?? 'The system'
          const label =
            entry.kind === 'changed'
              ? (FIELD_LABEL[entry.field ?? ''] ?? entry.label ?? entry.field ?? 'a field')
              : null
          return (
            <li key={entry.id} className="mx-activity-row">
              <Avatar name={entry.actorId ? who : null} size={24} />
              <div className="mx-activity-body">
                <span>
                  <span className="md-strong">{who}</span>{' '}
                  {entry.kind === 'created'
                    ? 'created this item'
                    : entry.kind === 'moved'
                      ? 'moved it'
                      : 'changed '}
                  {label ? (
                    <span className={entry.field?.startsWith('field:') ? 'mx-cf-col' : 'md-strong'}>
                      {label}
                    </span>
                  ) : null}
                  <time
                    className="md-meta mx-activity-time"
                    dateTime={entry.at}
                    title={exact(entry.at)}
                  >
                    {ageLabel(entry.at) === 'just now' ? 'just now' : `${ageLabel(entry.at)} ago`}
                  </time>
                </span>
                {entry.kind === 'moved'
                  ? change(String(entry.before), String(entry.after))
                  : entry.kind === 'changed'
                    ? change(show(entry, entry.before), show(entry, entry.after))
                    : null}
                {entry.imported ? <span className="md-meta">Imported history</span> : null}
                {entry.kind === 'moved' && entry.moveKind && MOVE_NOTE[entry.moveKind] ? (
                  <span className="md-meta">
                    {MOVE_NOTE[entry.moveKind]}
                    {entry.reason ? `: ${entry.reason}` : ''}
                  </span>
                ) : null}
              </div>
            </li>
          )
        })}
      </ol>
      {total > entries.length ? (
        <span className="md-meta">
          Showing the newest {entries.length} of {total}.
        </span>
      ) : null}
    </section>
  )
}

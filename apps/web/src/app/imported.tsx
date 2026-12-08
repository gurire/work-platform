/**
 * What an item brought with it from another tool (specs/import.md, DRAFT): former keys, the
 * facts with no field of their own, the matching record elsewhere, and its time log. Read-only;
 * an item that was not imported shows nothing here.
 */
import { importedApi } from './core-api'
import { nameOf, useAppData, useLoad } from './data'

const SOURCE_NAME: Record<string, string> = { jira: 'Jira' }
const SYSTEM_NAME: Record<string, string> = { userback: 'Userback' }

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

const moment = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

/** 95 → "1h 35m". Logged time is whole minutes. */
export function duration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`
}

export function ImportedPanel({ itemId }: { itemId: string }) {
  const { people } = useAppData()
  const loaded = useLoad(() => importedApi.get(itemId), `imported:${itemId}`)
  const info = loaded.data
  if (!info) return null
  const d = info.details
  const nothing =
    !d && info.formerKeys.length === 0 && info.external.length === 0 && info.worklogs.length === 0
  if (nothing) return null
  const source = SOURCE_NAME[info.source ?? ''] ?? 'another tool'
  const facts: [string, string][] = []
  if (d?.type) facts.push(['Type', d.type])
  if (d?.reporterId) facts.push(['Reporter', nameOf(people, d.reporterId) ?? '—'])
  if (d?.creatorId) facts.push(['Creator', nameOf(people, d.creatorId) ?? '—'])
  if (d?.priority) facts.push([`Priority in ${source}`, d.priority])
  if (d?.resolution) facts.push(['Resolution', d.resolution])
  if (d) facts.push(['Created', moment(d.createdAt)], ['Updated', moment(d.updatedAt)])
  if (d?.resolvedAt) facts.push(['Resolved', moment(d.resolvedAt)])
  if (d?.statusThere) facts.push([`Status when ${source} closed`, d.statusThere])
  if (d?.parentNotImported) facts.push(['Parent (not imported)', d.parentNotImported])
  if (d?.watchers) facts.push(['Watchers', String(d.watchers)])
  if (info.formerKeys.length > 0) facts.push(['Former keys', info.formerKeys.join(', ')])

  return (
    <section className="mx-subitems" aria-label={`From ${source}`}>
      <h3 className="mx-h3">From {source}</h3>
      {facts.length > 0 ? (
        <dl className="mx-imported">
          {facts.map(([label, value]) => (
            <div key={label} className="mx-imported-row">
              <dt className="md-meta">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {info.external.map((x) => {
        const name = SYSTEM_NAME[x.system] ?? x.system
        return (
          <div key={x.system} className="mx-link-row">
            <span className="md-meta mx-link-kind">{name}</span>
            {x.url ? (
              <a className="mx-mono" href={x.url} target="_blank" rel="noreferrer">
                {x.id}
              </a>
            ) : (
              <span className="mx-mono">{x.id}</span>
            )}
            <span className="mx-grow md-meta">
              {x.present === false ? `No longer in ${name}` : x.status ? `${x.status} there` : null}
              {x.matchedBy ? ` · matched by ${x.matchedBy}` : ''}
            </span>
          </div>
        )
      })}
      {info.worklogs.length > 0 ? (
        <details className="mx-imported-log">
          <summary>
            Time log · {duration(info.totalMinutes)} in {info.worklogs.length}{' '}
            {info.worklogs.length === 1 ? 'entry' : 'entries'}
          </summary>
          <table className="mx-imported-table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col" className="mx-center">
                  Time
                </th>
                <th scope="col">Note</th>
              </tr>
            </thead>
            <tbody>
              {info.worklogs.map((w) => (
                <tr key={w.id}>
                  <td>{day(w.startedAt)}</td>
                  <td>{nameOf(people, w.authorId) ?? '—'}</td>
                  <td className="mx-center mx-tnum">{duration(w.minutes)}</td>
                  <td>{w.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </section>
  )
}

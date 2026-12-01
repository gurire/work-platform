/**
 * The weekly briefing and the capacity note (specs/briefing.md, DRAFT). The briefing replaces
 * a hand-written status report: it is worked out from the items, and can be copied as text.
 */
import { useState } from 'react'
import { ageLabel, BRIEFING_DAYS, WAITING_LONG_DAYS } from '@wm/shared'
import { Avatar, Button, Card, StatusTag } from '../design/components'
import { FreshMark } from './commit'
import { briefApi, type Briefing, type CoreItem, type CoreTeam } from './core-api'
import { nameOf, useAppData, useLoad } from './data'
import { hrefFor } from './routes'

const short = (iso: string | null): string =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    : ''

const STATUS_TEXT: Record<Briefing['status'], string> = {
  on_track: 'On track',
  needs_attention: 'Needs attention',
  at_risk: 'At risk',
}

const STATUS_WHY: Record<Briefing['status'], string> = {
  on_track: 'Nothing is overdue, stale or stuck waiting.',
  needs_attention: 'Nothing is overdue, but some work is stale or has waited a while.',
  at_risk: 'Some work is past its due date.',
}

type Scope = { kind: 'project' | 'team'; id: string }

function Section({
  title,
  count,
  shown,
  empty,
  children,
}: {
  title: string
  count: number
  shown: number
  empty: string
  children: React.ReactNode
}) {
  return (
    <Card className="mx-list-group">
      <h2 className="mx-list-head">
        {title}
        <span className="md-meta">{count}</span>
      </h2>
      {count === 0 ? <p className="mx-pad md-meta">{empty}</p> : children}
      {count > shown ? <p className="mx-pad md-meta">and {count - shown} more</p> : null}
    </Card>
  )
}

function Row({ item, teams, note }: { item: CoreItem; teams: CoreTeam[]; note?: React.ReactNode }) {
  const { people } = useAppData()
  const team = teams.find((t) => t.id === item.teamId)
  return (
    <a className="mx-list-row mx-list-link" href={hrefFor({ page: 'item', key: item.key })}>
      <StatusTag
        type={item.stageType}
        name={team?.stages.find((s) => s.key === item.stageKey)?.name}
      />
      <span className="mx-grow">
        <span className="mx-block">{item.title}</span>
        <span className="mx-block md-meta">
          {item.key}
          {item.nextStep ? ` · Next: ${item.nextStep}` : ''}
        </span>
      </span>
      {note}
      <Avatar name={nameOf(people, item.assigneeId)} size={24} />
    </a>
  )
}

/** The same briefing as plain text, for pasting into an email or a chat. */
function asText(b: Briefing, name: (id: string | null) => string): string {
  const lines: string[] = [
    `${b.scope.name}: week of ${short(b.from)} to ${short(b.to)}`,
    `Status: ${STATUS_TEXT[b.status]}. ${b.counts.finished} finished, ${b.counts.moved} moved forward, ${b.counts.overdue} overdue, ${b.counts.open} open.`,
  ]
  const block = (title: string, count: number, rows: string[]) => {
    if (count === 0) return
    lines.push('', `${title} (${count})`, ...rows.map((r) => `- ${r}`))
    if (count > rows.length) lines.push(`- and ${count - rows.length} more`)
  }
  const owner = (i: CoreItem) => name(i.assigneeId) || 'nobody'
  block(
    'Finished',
    b.counts.finished,
    b.finished.map((i) => `${i.key} ${i.title} (${owner(i)})`),
  )
  block(
    'Moved forward',
    b.counts.moved,
    b.moved.map((i) => `${i.key} ${i.title} (${owner(i)})`),
  )
  block(
    'Overdue',
    b.counts.overdue,
    b.overdue.map((i) => `${i.key} ${i.title}, due ${short(i.dueOn)} (${owner(i)})`),
  )
  block(
    'Due in the next 7 days',
    b.counts.dueSoon,
    b.dueSoon.map((i) => `${i.key} ${i.title}, due ${short(i.dueOn)} (${owner(i)})`),
  )
  block(
    'Waiting more than 3 days',
    b.counts.waiting,
    b.waiting.map(
      (i) =>
        `${i.key} ${i.title}: waiting on ${name(i.waitingOn) || 'someone'}${i.waitingSince ? ` for ${ageLabel(i.waitingSince)}` : ''}`,
    ),
  )
  block(
    'Status not confirmed for 7 days',
    b.counts.stale,
    b.stale.map((i) => `${i.key} ${i.title} (${owner(i)})`),
  )
  block(
    'Decisions',
    b.decisions.length,
    b.decisions.map((d) => `${d.title}${d.reason ? `: ${d.reason}` : ''} (${name(d.decidedBy)})`),
  )
  return lines.join('\n')
}

export function BriefingView({ scope }: { scope: Scope }) {
  const { people, teams } = useAppData()
  const loaded = useLoad(() => briefApi.briefing(scope), `brief:${scope.kind}:${scope.id}`)
  const [copied, setCopied] = useState(false)
  const b = loaded.data
  if (loaded.error) return <p className="md-field-error">{loaded.error}</p>
  if (!b) return <p className="md-meta">Loading…</p>
  const name = (id: string | null) => nameOf(people, id) ?? ''
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asText(b, name))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className="mx-stack mx-brief">
      <Card className="mx-brief-head">
        <div className="mx-row mx-spread">
          <div>
            <p className="md-eyebrow">
              Week of {short(b.from)} to {short(b.to)}
            </p>
            <p className={`mx-brief-status mx-brief-${b.status}`}>{STATUS_TEXT[b.status]}</p>
            <p className="md-meta">{STATUS_WHY[b.status]}</p>
          </div>
          <Button size="s" onClick={copy}>
            {copied ? 'Copied' : 'Copy as text'}
          </Button>
        </div>
        <dl className="mx-brief-stats">
          <div>
            <dt>Finished</dt>
            <dd>{b.counts.finished}</dd>
          </div>
          <div>
            <dt>Moved forward</dt>
            <dd>{b.counts.moved}</dd>
          </div>
          <div>
            <dt>Added</dt>
            <dd>{b.counts.added}</dd>
          </div>
          <div>
            <dt>Overdue</dt>
            <dd>{b.counts.overdue}</dd>
          </div>
          <div>
            <dt>Open</dt>
            <dd>{b.counts.open}</dd>
          </div>
          <div>
            <dt>Done overall</dt>
            <dd>{b.progress.percent}%</dd>
          </div>
        </dl>
      </Card>

      <Section
        title="Finished this week"
        count={b.counts.finished}
        shown={b.finished.length}
        empty="Nothing was finished in the last 7 days."
      >
        {b.finished.map((i) => (
          <Row key={i.id} item={i} teams={teams} />
        ))}
      </Section>
      <Section
        title="Moved forward"
        count={b.counts.moved}
        shown={b.moved.length}
        empty="Nothing started or went to review in the last 7 days."
      >
        {b.moved.map((i) => (
          <Row key={i.id} item={i} teams={teams} />
        ))}
      </Section>
      <Section
        title="Overdue"
        count={b.counts.overdue}
        shown={b.overdue.length}
        empty="Nothing is past its due date."
      >
        {b.overdue.map((i) => (
          <Row
            key={i.id}
            item={i}
            teams={teams}
            note={<span className="md-field-error">Due {short(i.dueOn)}</span>}
          />
        ))}
      </Section>
      <Section
        title="Needs attention"
        count={b.counts.waiting + b.counts.stale}
        shown={b.waiting.length + b.stale.length}
        empty={`Nothing has waited more than ${WAITING_LONG_DAYS} days or gone ${BRIEFING_DAYS} days without a confirmed status.`}
      >
        {b.waiting.map((i) => (
          <Row
            key={`w-${i.id}`}
            item={i}
            teams={teams}
            note={
              <span className="mx-fresh mx-fresh-stale">
                Waiting on {name(i.waitingOn).split(' ')[0] || 'someone'}
                {i.waitingSince ? ` for ${ageLabel(i.waitingSince)}` : ''}
              </span>
            }
          />
        ))}
        {b.stale.map((i) => (
          <Row key={`s-${i.id}`} item={i} teams={teams} note={<FreshMark item={i} staleOnly />} />
        ))}
      </Section>
      <Section
        title="Due in the next 7 days"
        count={b.counts.dueSoon}
        shown={b.dueSoon.length}
        empty="Nothing is due in the next 7 days."
      >
        {b.dueSoon.map((i) => (
          <Row
            key={i.id}
            item={i}
            teams={teams}
            note={<span className="md-meta">Due {short(i.dueOn)}</span>}
          />
        ))}
      </Section>
      <Section
        title="Decisions this week"
        count={b.decisions.length}
        shown={b.decisions.length}
        empty="No decisions were recorded in the last 7 days."
      >
        {b.decisions.map((d) => (
          <a
            key={d.id}
            className="mx-list-row mx-list-link"
            href={hrefFor({ page: 'item', key: d.itemKey })}
          >
            <span className="mx-grow">
              <span className="mx-block md-strong">{d.title}</span>
              {d.reason ? <span className="mx-decision-reason">{d.reason}</span> : null}
              <span className="mx-block md-meta">
                {name(d.decidedBy)} · {short(d.decidedOn)} · {d.itemKey}
              </span>
            </span>
          </a>
        ))}
      </Section>
    </div>
  )
}

/** Under the due date: how full the owner's week is, with a warning when it is over. */
export function CapacityNote({ item }: { item: CoreItem }) {
  const { people } = useAppData()
  const active = item.stageType !== 'done' && item.assigneeId !== null && item.dueOn !== null
  const loaded = useLoad(
    () => (active ? briefApi.capacity(item.id) : Promise.resolve(null)),
    `cap:${item.id}:${item.dueOn}:${item.estimate}:${item.assigneeId}:${item.stageType}`,
  )
  const c = loaded.data
  if (!active || !c) return null
  const who = nameOf(people, c.ownerId)?.split(' ')[0] ?? 'The owner'
  const week = `the week of ${short(c.weekStart)}`
  if (c.over > 0)
    return (
      <span className="mx-capacity mx-capacity-over" role="status">
        {who} has {c.load} of {c.capacity} {c.unit} due in {week}: {c.over} over. Move the date,
        lower the estimate or give it to someone else.
      </span>
    )
  return (
    <span className="mx-capacity">
      {who} has {c.load} of {c.capacity} {c.unit} due in {week}.
    </span>
  )
}

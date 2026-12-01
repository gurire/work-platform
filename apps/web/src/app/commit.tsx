/**
 * Commitments in the Midnight app (specs/commitments.md, DRAFT): the next step and waiting-on
 * block on an item, the freshness mark, and the decision log.
 */
import { useState } from 'react'
import { ageLabel, COMMITMENT_LIMITS, freshnessOf } from '@wm/shared'
import { Button, Card, EmptyState } from '../design/components'
import { commitApi, type CoreItem, type Decision } from './core-api'
import { nameOf, useAppData, useLoad } from './data'
import { hrefFor } from './routes'

const dayMonth = (iso: string): string =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })

/**
 * How recently the item's status was confirmed. Cards pass `staleOnly` so a board stays calm:
 * only the items nobody has confirmed lately carry a mark.
 */
export function FreshMark({
  item,
  staleOnly = false,
}: {
  item: Pick<CoreItem, 'confirmedAt' | 'stageType'>
  staleOnly?: boolean
}) {
  const state = freshnessOf(item.confirmedAt, item.stageType)
  if (state === 'closed' || (state === 'fresh' && staleOnly)) return null
  // Work that has not started cannot go stale: lists only flag work in progress or in review.
  if (staleOnly && item.stageType === 'waiting') return null
  const age = item.confirmedAt ? ageLabel(item.confirmedAt) : null
  const text =
    state === 'stale'
      ? age
        ? `Not confirmed for ${age}`
        : 'Never confirmed'
      : age === 'just now'
        ? 'Confirmed just now'
        : `Confirmed ${age} ago`
  return (
    <span
      className={state === 'stale' ? 'mx-fresh mx-fresh-stale' : 'mx-fresh'}
      title={
        state === 'stale'
          ? 'Nobody has moved or confirmed this item in the last 7 days, so its status may be out of date.'
          : 'The status was moved or confirmed in the last 7 days.'
      }
    >
      <span className="mx-fresh-dot" aria-hidden="true" />
      {text}
    </span>
  )
}

/** The next step, who the item is waiting on, and "Still accurate". Hidden on finished items. */
export function NextStep({
  item,
  canEdit,
  run,
}: {
  item: CoreItem
  canEdit: boolean
  run: (fn: () => Promise<unknown>) => Promise<void>
}) {
  const { people } = useAppData()
  if (item.stageType === 'done') return null
  return (
    <section className="mx-next" aria-label="Next step">
      <div className="mx-row mx-spread">
        <h3 className="mx-h3">Next step</h3>
        <span className="mx-row">
          <FreshMark item={item} />
          {canEdit ? (
            <Button size="s" kind="ghost" onClick={() => run(() => commitApi.confirm(item.id))}>
              Still accurate
            </Button>
          ) : null}
        </span>
      </div>
      <input
        key={item.nextStep ?? ''}
        className="md-input"
        aria-label="Next step"
        placeholder={canEdit ? 'What happens next? Press Enter to save' : 'No next step yet'}
        maxLength={COMMITMENT_LIMITS.nextStep}
        defaultValue={item.nextStep ?? ''}
        readOnly={!canEdit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        onBlur={(e) => {
          const nextStep = e.currentTarget.value.trim()
          if (nextStep !== (item.nextStep ?? ''))
            void run(() => commitApi.commitment(item.id, { nextStep: nextStep || null }))
        }}
      />
      <label className="mx-row md-meta">
        Waiting on
        <select
          className="md-select mx-select-inline"
          aria-label="Waiting on"
          value={item.waitingOn ?? ''}
          disabled={!canEdit}
          onChange={(e) =>
            run(() => commitApi.commitment(item.id, { waitingOn: e.target.value || null }))
          }
        >
          <option value="">Nobody</option>
          {people
            .filter((p) => p.id !== item.assigneeId)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
        {item.waitingOn && item.waitingSince ? (
          <span>for {ageLabel(item.waitingSince)}</span>
        ) : null}
      </label>
    </section>
  )
}

function DecisionText({ decision }: { decision: Decision }) {
  const { people } = useAppData()
  return (
    <>
      <span className="mx-block md-strong">{decision.title}</span>
      {decision.reason ? <span className="mx-decision-reason">{decision.reason}</span> : null}
      <span className="mx-block md-meta">
        Decided by {nameOf(people, decision.decidedBy) ?? 'someone'} ·{' '}
        {dayMonth(decision.decidedOn)}
      </span>
    </>
  )
}

/** The item's decisions, newest first, with a form to record one. */
export function DecisionsPanel({ itemId }: { itemId: string }) {
  const { people, me } = useAppData()
  const loaded = useLoad(() => commitApi.decisions(itemId), `decisions:${itemId}`)
  const [title, setTitle] = useState('')
  const [reason, setReason] = useState('')
  const [by, setBy] = useState('')
  const [error, setError] = useState<string | null>(null)
  const data = loaded.data
  if (loaded.error) return <p className="md-field-error">{loaded.error}</p>
  if (!data) return <p className="md-meta">Loading…</p>

  const act = async (fn: () => Promise<unknown>) => {
    setError(null)
    try {
      await fn()
      loaded.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const record = () =>
    act(async () => {
      await commitApi.addDecision(itemId, {
        title: title.trim(),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(by ? { decidedBy: by } : {}),
      })
      setTitle('')
      setReason('')
    })

  return (
    <div className="mx-stack">
      {data.decisions.length === 0 ? (
        <p className="md-meta">
          No decisions recorded. Write down a choice and its reason so it can be found later.
        </p>
      ) : null}
      {data.decisions.map((d) => (
        <div key={d.id} className="mx-decision">
          <span className="mx-grow">
            <DecisionText decision={d} />
          </span>
          {data.canAdd ? (
            <Button size="s" kind="ghost" onClick={() => act(() => commitApi.removeDecision(d.id))}>
              Remove
            </Button>
          ) : null}
        </div>
      ))}
      {data.canAdd ? (
        <div className="mx-stack">
          <input
            className="md-input"
            aria-label="What was decided"
            placeholder="What was decided?"
            maxLength={COMMITMENT_LIMITS.decisionTitle}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            className="md-textarea"
            aria-label="Why"
            placeholder="Why? What were the other options?"
            maxLength={COMMITMENT_LIMITS.decisionReason}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="mx-row">
            <label className="mx-row md-meta">
              Decided by
              <select
                className="md-select mx-select-inline"
                aria-label="Decided by"
                value={by || me?.id || ''}
                onChange={(e) => setBy(e.target.value)}
              >
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <Button kind="primary" size="s" disabled={!title.trim()} onClick={record}>
              Record decision
            </Button>
          </div>
          {error ? <span className="md-field-error">{error}</span> : null}
        </div>
      ) : null}
    </div>
  )
}

/** Every decision recorded on a project's items, newest first. Each row opens its item. */
export function ProjectDecisions({ projectId }: { projectId: string }) {
  const loaded = useLoad(() => commitApi.projectDecisions(projectId), `pd:${projectId}`)
  if (loaded.error) return <p className="md-field-error">{loaded.error}</p>
  if (!loaded.data) return <p className="md-meta">Loading…</p>
  return (
    <Card className="mx-list-group">
      <h2 className="mx-list-head">Decision log</h2>
      {loaded.data.length === 0 ? (
        <EmptyState
          title="No decisions yet"
          text="Record a decision on any item in this project and it shows up here."
        />
      ) : null}
      {loaded.data.map((d) => (
        <a
          key={d.id}
          className="mx-list-row mx-list-link"
          href={hrefFor({ page: 'item', key: d.itemKey })}
        >
          <span className="mx-grow">
            <DecisionText decision={d} />
          </span>
          <span className="md-meta">
            {d.itemKey} · {d.itemTitle}
          </span>
        </a>
      ))}
    </Card>
  )
}

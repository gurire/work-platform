/**
 * The weekly briefing (specs/briefing.md, DRAFT): sorts a project's or team's items into what
 * finished, what moved, what is late and what needs attention. Pure, so it is easy to test;
 * the API supplies the rows and the dates.
 */
import { FRESH_DAYS } from './commitments.js'
import type { DoneOutcome, StageType } from './core.js'

/** The briefing looks back this many days. */
export const BRIEFING_DAYS = 7
/** A wait longer than this many days is called out. */
export const WAITING_LONG_DAYS = 3

export interface BriefItem {
  readonly id: string
  readonly stageType: StageType
  readonly doneOutcome: DoneOutcome | null
  /** ISO date, or null. */
  readonly dueOn: string | null
  /** When the item entered its current stage. */
  readonly enteredAt: string
  readonly createdAt: string
  readonly confirmedAt: string | null
  readonly waitingOn: string | null
  readonly waitingSince: string | null
}

/** at_risk: something is overdue. needs_attention: stale or long waits. Otherwise on_track. */
export type BriefingStatus = 'on_track' | 'needs_attention' | 'at_risk'

export interface BriefingGroups {
  /** Completed in the period, newest first. */
  readonly finished: string[]
  readonly cancelled: string[]
  /** Open, and entered a Doing or Review stage in the period. */
  readonly moved: string[]
  readonly added: string[]
  /** Open and past due, most overdue first. */
  readonly overdue: string[]
  /** Open and due from today to 7 days ahead, soonest first. */
  readonly dueSoon: string[]
  /** In Doing or Review with no confirmed status for 7 days, oldest first. */
  readonly stale: string[]
  /** Waiting on someone for more than 3 days, longest first. */
  readonly waiting: string[]
  readonly open: number
  readonly status: BriefingStatus
}

const DAY_MS = 86_400_000

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function buildBriefing(
  items: readonly BriefItem[],
  now: number,
  today: string,
): BriefingGroups {
  const since = now - BRIEFING_DAYS * DAY_MS
  const horizon = addDays(today, BRIEFING_DAYS)
  const at = (iso: string | null) => (iso === null ? Number.NaN : Date.parse(iso))
  const by =
    <T>(key: (i: BriefItem) => T, dir: 1 | -1 = 1) =>
    (a: BriefItem, b: BriefItem) =>
      key(a) < key(b) ? -dir : key(a) > key(b) ? dir : 0
  const ids = (list: BriefItem[]) => list.map((i) => i.id)

  const open = items.filter((i) => i.stageType !== 'done')
  const recent = (i: BriefItem) => at(i.enteredAt) >= since
  const finished = items
    .filter((i) => i.stageType === 'done' && i.doneOutcome !== 'cancelled' && recent(i))
    .sort(by((i) => at(i.enteredAt), -1))
  const cancelled = items.filter(
    (i) => i.stageType === 'done' && i.doneOutcome === 'cancelled' && recent(i),
  )
  const moved = open
    .filter((i) => (i.stageType === 'doing' || i.stageType === 'review') && recent(i))
    .sort(by((i) => at(i.enteredAt), -1))
  const added = items.filter((i) => at(i.createdAt) >= since)
  const overdue = open
    .filter((i) => i.dueOn !== null && i.dueOn < today)
    .sort(by((i) => i.dueOn ?? ''))
  const dueSoon = open
    .filter((i) => i.dueOn !== null && i.dueOn >= today && i.dueOn <= horizon)
    .sort(by((i) => i.dueOn ?? ''))
  const stale = open
    .filter(
      (i) =>
        (i.stageType === 'doing' || i.stageType === 'review') &&
        !(at(i.confirmedAt) > now - FRESH_DAYS * DAY_MS),
    )
    .sort(by((i) => at(i.confirmedAt) || 0))
  const waiting = open
    .filter((i) => i.waitingOn !== null && at(i.waitingSince) <= now - WAITING_LONG_DAYS * DAY_MS)
    .sort(by((i) => at(i.waitingSince)))

  return {
    finished: ids(finished),
    cancelled: ids(cancelled),
    moved: ids(moved),
    added: ids(added),
    overdue: ids(overdue),
    dueSoon: ids(dueSoon),
    stale: ids(stale),
    waiting: ids(waiting),
    open: open.length,
    status:
      overdue.length > 0
        ? 'at_risk'
        : stale.length > 0 || waiting.length > 0
          ? 'needs_attention'
          : 'on_track',
  }
}

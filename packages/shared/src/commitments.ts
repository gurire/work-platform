/**
 * Commitments (specs/commitments.md, DRAFT): an item's next step, who it is waiting on, how
 * recently its status was confirmed, and the decisions recorded against it.
 */
import type { StageType } from './core.js'

/** A status confirmed within this many days is fresh; older is stale. */
export const FRESH_DAYS = 7

export const COMMITMENT_LIMITS = {
  nextStep: 200,
  decisionTitle: 200,
  decisionReason: 2000,
} as const

/** fresh: confirmed recently. stale: nobody has confirmed it lately. closed: finished work. */
export type Freshness = 'fresh' | 'stale' | 'closed'

const DAY_MS = 86_400_000

const ms = (value: string | Date): number =>
  typeof value === 'string' ? Date.parse(value) : value.getTime()

/**
 * How far to trust an item's status. A status counts as confirmed when the item last changed
 * stage, when its next step or waiting-on was set, or when someone said it is still accurate.
 */
export function freshnessOf(
  confirmedAt: string | Date | null,
  stageType: StageType,
  now: number = Date.now(),
): Freshness {
  if (stageType === 'done') return 'closed'
  if (confirmedAt === null) return 'stale'
  const at = ms(confirmedAt)
  if (Number.isNaN(at)) return 'stale'
  return now - at >= FRESH_DAYS * DAY_MS ? 'stale' : 'fresh'
}

/** A short age: "just now", "5m", "3h", "2d", "3w". Never negative. */
export function ageLabel(since: string | Date, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - ms(since)) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 14) return `${days}d`
  return `${Math.floor(days / 7)}w`
}

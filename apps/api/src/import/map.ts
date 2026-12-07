/**
 * Pure rules that turn bundle values into ours (docs/import-plan.md, section 3). No database and
 * no files here, so every rule can be tested with made-up records.
 */
import type { BundleProject } from './bundle.js'

export type StageType = 'waiting' | 'doing' | 'review' | 'done'
export type DoneOutcome = 'completed' | 'cancelled'
export type LegacyCategory = 'todo' | 'in_progress' | 'done' | 'cancelled'

export interface StagePlan {
  key: string
  name: string
  type: StageType
  outcome: DoneOutcome | null
  category: LegacyCategory
  position: number
}

/** Lower case, words joined by underscores, starts with a letter, at most `max` characters. */
export function slug(name: string, max = 40): string {
  const base = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  const lettered = /^[a-z]/.test(base) ? base : `f_${base}`
  return lettered.slice(0, max).replace(/_+$/g, '') || 'field'
}

/** Field and status names are compared ignoring case and surrounding spaces. */
export function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

export function legacyCategory(type: StageType, outcome: DoneOutcome | null): LegacyCategory {
  if (type === 'waiting') return 'todo'
  if (type === 'done') return outcome === 'cancelled' ? 'cancelled' : 'done'
  return 'in_progress'
}

/** The owner's decisions on stage types (plan section 3.2), where they differ from the bundle. */
export interface StageOverrides {
  /** team key -> status name (lower case) -> type. */
  types: Record<string, Record<string, { type: StageType; outcome?: DoneOutcome }>>
  /** Empty stages to add: team key -> stages, placed after the named status or first. */
  extra: Record<string, { name: string; type: StageType; after?: string }[]>
}

export const NO_OVERRIDES: StageOverrides = { types: {}, extra: {} }

export function planStages(project: BundleProject, overrides: StageOverrides): StagePlan[] {
  const chosen = overrides.types[project.key] ?? {}
  const ordered = [...project.workflow].sort((a, b) => a.order - b.order)
  const list: Omit<StagePlan, 'position' | 'key' | 'category'>[] = ordered.map((w) => {
    const pick = chosen[w.status.trim().toLowerCase()]
    const type: StageType =
      pick?.type ?? (w.category === 'todo' ? 'waiting' : w.category === 'done' ? 'done' : 'doing')
    return {
      name: w.status.trim(),
      type,
      outcome: type === 'done' ? (pick?.outcome ?? 'completed') : null,
    }
  })
  for (const extra of overrides.extra[project.key] ?? []) {
    if (list.some((s) => sameName(s.name, extra.name))) continue
    const at = extra.after ? list.findIndex((s) => sameName(s.name, extra.after!)) + 1 : 0
    list.splice(at, 0, { name: extra.name, type: extra.type, outcome: null })
  }
  const keys = new Set<string>()
  return list.map((stage, i) => {
    let key = slug(stage.name, 30)
    while (keys.has(key)) key = `${key}_${i + 1}`
    keys.add(key)
    return {
      ...stage,
      key,
      category: legacyCategory(stage.type, stage.outcome),
      position: i + 1,
    }
  })
}

export type FieldType = 'short_text' | 'long_text' | 'number' | 'date' | 'pick_one' | 'link'

const FIELD_TYPES: Record<string, FieldType> = {
  text: 'short_text',
  longtext: 'long_text',
  url: 'link',
  integer: 'number',
  number: 'number',
  date: 'date',
  select: 'pick_one',
}

export function fieldType(bundleType: string): FieldType | null {
  return FIELD_TYPES[bundleType] ?? null
}

const PRIORITY: Record<string, number> = {
  highest: 4,
  blocker: 4,
  critical: 4,
  urgent: 4,
  high: 3,
  major: 3,
  medium: 2,
  normal: 2,
  low: 1,
  minor: 1,
  lowest: 1,
  trivial: 1,
}

/** 0 none, 1 low, 2 medium, 3 high, 4 urgent. `known` is false for a name with no rule. */
export function priorityOf(name: string | null | undefined): { value: number; known: boolean } {
  if (!name || !name.trim()) return { value: 0, known: true }
  const value = PRIORITY[name.trim().toLowerCase()]
  return value === undefined ? { value: 0, known: false } : { value, known: true }
}

const KINDS: Record<string, string> = {
  epic: 'epic',
  story: 'story',
  bug: 'bug',
  task: 'task',
  'sub-task': 'task',
  subtask: 'task',
}

export function kindOf(type: string): { kind: string; known: boolean } {
  const kind = KINDS[type.trim().toLowerCase()]
  return kind ? { kind, known: true } : { kind: 'task', known: false }
}

export type LinkKind = 'relates_to' | 'duplicate_of' | 'blocks'

/**
 * A Jira relation as seen from one ticket, turned into one of our kinds and a direction.
 * `reverse` means the link runs from the other ticket to this one.
 */
export function linkOf(relation: string): { kind: LinkKind; reverse: boolean; known: boolean } {
  const r = relation.trim().toLowerCase()
  if (r === 'blocks') return { kind: 'blocks', reverse: false, known: true }
  if (r === 'is blocked by') return { kind: 'blocks', reverse: true, known: true }
  if (r === 'duplicates') return { kind: 'duplicate_of', reverse: false, known: true }
  if (r === 'is duplicated by') return { kind: 'duplicate_of', reverse: true, known: true }
  if (r === 'relates to' || r === 'is related to')
    return { kind: 'relates_to', reverse: false, known: true }
  return { kind: 'relates_to', reverse: false, known: false }
}

/** Whole minutes from seconds (ADR 0004), rounding half to even. */
export function minutesOf(seconds: number): { minutes: number; exact: boolean } {
  const whole = Math.trunc(seconds / 60)
  const rest = seconds - whole * 60
  if (rest === 0) return { minutes: whole, exact: true }
  const up = rest > 30 || (rest === 30 && whole % 2 === 1)
  return { minutes: up ? whole + 1 : whole, exact: false }
}

/** A custom field value in the shape our field type stores. `ok` false means "kept as text". */
export function fieldValue(type: FieldType, raw: unknown): { value: unknown; ok: boolean } | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string' && (!raw.trim() || raw.trim() === 'None')) return null
  if (type === 'number') {
    const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
    return Number.isFinite(n) ? { value: n, ok: true } : { value: String(raw), ok: false }
  }
  if (type === 'date') {
    const text = String(raw).trim().slice(0, 10)
    return /^\d{4}-\d{2}-\d{2}$/.test(text)
      ? { value: text, ok: true }
      : { value: String(raw), ok: false }
  }
  if (type === 'link') {
    const text = String(raw).trim()
    return { value: text, ok: /^https?:\/\/\S+$/i.test(text) }
  }
  return { value: typeof raw === 'string' ? raw.trim() : String(raw), ok: true }
}

/** A file name our 200-character limit accepts, keeping the extension. */
export function shortName(name: string, max = 200): string {
  const clean = name.trim() || 'file'
  if (clean.length <= max) return clean
  const dot = clean.lastIndexOf('.')
  const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : ''
  return clean.slice(0, max - ext.length) + ext
}

/** A timestamp from the bundle, or null when it is missing or not a date. */
export function isoTime(value: string | null | undefined): string | null {
  if (!value) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}

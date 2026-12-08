/**
 * What an import run found and did. A report holds record IDs, keys, field and status names and
 * counts. It never holds titles, descriptions, comments or people's names.
 */
export interface Finding {
  code: string
  count: number
  /** The first few record IDs or keys, to find the records by. */
  ids: string[]
}

export interface Tally {
  created: number
  updated: number
  unchanged: number
  skipped: number
}

const KEEP_IDS = 50

export class Report {
  readonly tallies = new Map<string, Tally>()
  private readonly found = new Map<string, Finding>()
  /** Values worth a look before the real run: names only, never ticket text. */
  readonly distinct: Record<string, Set<string>> = {}
  readonly notes: Record<string, unknown> = {}

  tally(kind: string): Tally {
    let t = this.tallies.get(kind)
    if (!t) {
      t = { created: 0, updated: 0, unchanged: 0, skipped: 0 }
      this.tallies.set(kind, t)
    }
    return t
  }

  finding(code: string, id: string): void {
    let f = this.found.get(code)
    if (!f) {
      f = { code, count: 0, ids: [] }
      this.found.set(code, f)
    }
    f.count += 1
    if (f.ids.length < KEEP_IDS) f.ids.push(id)
  }

  seen(group: string, value: string | null | undefined): void {
    if (value === null || value === undefined) return
    ;(this.distinct[group] ??= new Set()).add(value)
  }

  get findings(): Finding[] {
    return [...this.found.values()].sort((a, b) => a.code.localeCompare(b.code))
  }

  has(code: string): boolean {
    return this.found.has(code)
  }

  toJSON(): Record<string, unknown> {
    return {
      counts: Object.fromEntries(this.tallies),
      findings: this.findings,
      distinct: Object.fromEntries(
        Object.entries(this.distinct).map(([k, v]) => [k, [...v].sort()]),
      ),
      notes: this.notes,
    }
  }

  /** A few lines for the terminal: counts and finding codes only. */
  summary(): string[] {
    const lines: string[] = []
    for (const [kind, t] of this.tallies)
      lines.push(
        `${kind.padEnd(12)} create ${t.created}  update ${t.updated}  same ${t.unchanged}  skip ${t.skipped}`,
      )
    for (const f of this.findings)
      // Team keys are safe to print, and say which team a team-level finding is about.
      lines.push(
        `! ${f.code}: ${f.count}${f.code.startsWith('team_') ? ` (${f.ids.join(', ')})` : ''}`,
      )
    return lines
  }
}

/** Findings that stop a real run. Everything else is reported and the import carries on. */
export const BLOCKING = new Set([
  'manifest_hash_mismatch',
  'team_exists',
  'item_key_taken',
  'unknown_status',
  'ticket_in_wrong_project',
])

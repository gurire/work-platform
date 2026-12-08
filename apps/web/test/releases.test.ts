import { describe, expect, it } from 'vitest'
import { CURRENT, RELEASES } from '../src/app/releases'

const parts = (version: string) => version.split('.').map(Number)
const newer = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  }
  return false
}

describe('version notes', () => {
  it('numbers every version with three or four parts', () => {
    for (const r of RELEASES) expect(r.version).toMatch(/^\d+\.\d+\.\d+(\.\d+)?$/)
  })

  it('lists the newest first, with no version twice', () => {
    expect(CURRENT).toBe(RELEASES[0])
    for (let i = 1; i < RELEASES.length; i++)
      expect(newer(RELEASES[i - 1]!.version, RELEASES[i]!.version)).toBe(true)
  })

  it('keeps the notes brief', () => {
    for (const r of RELEASES) {
      expect(r.notes.length).toBeGreaterThan(0)
      expect(r.notes.length).toBeLessThanOrEqual(6)
      for (const note of r.notes) expect(note.length).toBeLessThanOrEqual(160)
    }
  })
})

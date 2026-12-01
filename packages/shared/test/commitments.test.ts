import { describe, expect, it } from 'vitest'
import { ageLabel, freshnessOf, FRESH_DAYS } from '../src/commitments.js'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString()

describe('freshnessOf', () => {
  it('is fresh inside the window and stale from the last day of it', () => {
    expect(freshnessOf(ago(1), 'doing', NOW)).toBe('fresh')
    expect(freshnessOf(ago(FRESH_DAYS * 24 - 1), 'review', NOW)).toBe('fresh')
    expect(freshnessOf(ago(FRESH_DAYS * 24), 'waiting', NOW)).toBe('stale')
  })

  it('treats never-confirmed and unreadable times as stale', () => {
    expect(freshnessOf(null, 'doing', NOW)).toBe('stale')
    expect(freshnessOf('not a date', 'doing', NOW)).toBe('stale')
  })

  it('never calls finished work stale', () => {
    expect(freshnessOf(ago(24 * 90), 'done', NOW)).toBe('closed')
    expect(freshnessOf(null, 'done', NOW)).toBe('closed')
  })

  it('accepts a Date', () => {
    expect(freshnessOf(new Date(NOW - 1000), 'doing', NOW)).toBe('fresh')
  })
})

describe('ageLabel', () => {
  it('uses the largest sensible unit', () => {
    expect(ageLabel(ago(0), NOW)).toBe('just now')
    expect(ageLabel(new Date(NOW - 5 * 60_000), NOW)).toBe('5m')
    expect(ageLabel(ago(3), NOW)).toBe('3h')
    expect(ageLabel(ago(48), NOW)).toBe('2d')
    expect(ageLabel(ago(24 * 13), NOW)).toBe('13d')
    expect(ageLabel(ago(24 * 21), NOW)).toBe('3w')
  })

  it('never goes negative for a time slightly in the future', () => {
    expect(ageLabel(new Date(NOW + 60_000), NOW)).toBe('just now')
  })
})

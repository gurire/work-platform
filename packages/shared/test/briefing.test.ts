import { describe, expect, it } from 'vitest'
import { buildBriefing, type BriefItem } from '../src/briefing.js'

const NOW = Date.parse('2026-12-01T06:30:00Z')
const TODAY = '2026-12-01'
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString()

const item = (id: string, over: Partial<BriefItem> = {}): BriefItem => ({
  id,
  stageType: 'doing',
  doneOutcome: null,
  dueOn: null,
  enteredAt: ago(1),
  createdAt: ago(30),
  confirmedAt: ago(1),
  waitingOn: null,
  waitingSince: null,
  ...over,
})

describe('buildBriefing', () => {
  it('sorts items into the week’s groups', () => {
    const b = buildBriefing(
      [
        item('done-new', { stageType: 'done', doneOutcome: 'completed', enteredAt: ago(2) }),
        item('done-old', { stageType: 'done', doneOutcome: 'completed', enteredAt: ago(9) }),
        item('cancelled', { stageType: 'done', doneOutcome: 'cancelled', enteredAt: ago(1) }),
        item('moved', { stageType: 'review', enteredAt: ago(3) }),
        item('backlog-new', { stageType: 'waiting', createdAt: ago(2), enteredAt: ago(2) }),
        item('old-doing', { enteredAt: ago(20), confirmedAt: ago(2) }),
      ],
      NOW,
      TODAY,
    )
    expect(b.finished).toEqual(['done-new'])
    expect(b.cancelled).toEqual(['cancelled'])
    expect(b.moved).toEqual(['moved'])
    expect(b.added).toEqual(['backlog-new'])
    expect(b.open).toBe(3)
    expect(b.status).toBe('on_track')
  })

  it('lists overdue most-late first and due-soon soonest first, open items only', () => {
    const b = buildBriefing(
      [
        item('late-2', { dueOn: '2026-11-29' }),
        item('late-9', { dueOn: '2026-11-22' }),
        item('today', { dueOn: TODAY }),
        item('in-7', { dueOn: '2026-12-08' }),
        item('in-8', { dueOn: '2026-12-09' }),
        item('late-but-done', { stageType: 'done', doneOutcome: 'completed', dueOn: '2026-11-01' }),
      ],
      NOW,
      TODAY,
    )
    expect(b.overdue).toEqual(['late-9', 'late-2'])
    expect(b.dueSoon).toEqual(['today', 'in-7'])
    expect(b.status).toBe('at_risk')
  })

  it('flags stale work in progress and long waits, but not unstarted work', () => {
    const b = buildBriefing(
      [
        item('stale', { confirmedAt: ago(8), enteredAt: ago(8) }),
        item('never', { stageType: 'review', confirmedAt: null, enteredAt: ago(12) }),
        item('fresh', { confirmedAt: ago(6) }),
        item('backlog', { stageType: 'waiting', confirmedAt: ago(40), enteredAt: ago(40) }),
        item('wait-long', { waitingOn: 'u2', waitingSince: ago(5) }),
        item('wait-longer', { waitingOn: 'u3', waitingSince: ago(9) }),
        item('wait-short', { waitingOn: 'u2', waitingSince: ago(1) }),
      ],
      NOW,
      TODAY,
    )
    expect(b.stale).toEqual(['never', 'stale'])
    expect(b.waiting).toEqual(['wait-longer', 'wait-long'])
    expect(b.status).toBe('needs_attention')
  })

  it('is on track with nothing to report', () => {
    const b = buildBriefing([], NOW, TODAY)
    expect(b).toMatchObject({ open: 0, status: 'on_track', finished: [], overdue: [] })
  })
})

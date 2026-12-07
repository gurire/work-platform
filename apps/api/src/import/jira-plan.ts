/**
 * The owner's decisions for the NP, NDAP and ND2 import (docs/import-plan.md, sections 3.2 and 8,
 * approved on 7 December 2026). Stage and field names only; no ticket content.
 */
import type { StageOverrides } from './map.js'

export const JIRA_STAGES: StageOverrides = {
  types: {
    ND2: {
      analysis: { type: 'waiting' },
      sourcing: { type: 'doing' },
      processing: { type: 'doing' },
      validation: { type: 'doing' },
      'pmu-review': { type: 'done', outcome: 'completed' },
      hold: { type: 'waiting' },
      drop: { type: 'done', outcome: 'cancelled' },
    },
  },
  extra: {
    // A team needs a Doing stage; the bundle has none for NDAP (decision 2).
    NDAP: [{ name: 'In progress', type: 'doing', after: 'On-Hold (NR)' }],
    // NP's statuses that hold no tickets today, kept for new work (decision 3). They start as
    // plain Doing and Waiting stages; a team admin can make Review a review stage while it is empty.
    NP: [
      { name: 'Backlog', type: 'waiting' },
      { name: 'In Progress', type: 'doing', after: 'Hold' },
      { name: 'Review', type: 'doing', after: 'In Progress' },
    ],
  },
}

/** Left out until fields can be private (decision 8). */
export const JIRA_SKIP_FIELDS = ['OTSI Internal Comment']

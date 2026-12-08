/**
 * The version shown at the top of the app, and what changed in each one. Newest first.
 *
 * Numbering is MAJOR.MINOR.PATCH: a new feature raises the middle number, a fix raises the last.
 * Every branch that changes what people see adds an entry here (or adds to the newest one if it
 * has not shipped yet), with one or two short lines for each main point.
 */
export interface Release {
  version: string
  /** The day it was written up, as shown to people. */
  date?: string
  notes: readonly string[]
}

export const RELEASES: readonly Release[] = [
  {
    version: '1.3.0',
    date: '8 Dec 2026',
    notes: [
      'Dashboards: new "Created vs finished" and "Trend over time" charts, by week or month.',
      'Bars can lie flat or stand up; use the swap button, as on a pivot.',
      'Drag widgets to reorder them, duplicate a dashboard, and download any widget as CSV.',
      'This version number, with what changed, at the top of every page.',
    ],
  },
  {
    version: '1.2.0',
    notes: [
      'Dashboards you build yourself: numbers, pies, bars, pivot tables and lists; leads create and share them.',
      'Pivot tables can swap rows and columns.',
    ],
  },
  {
    version: '1.1.0',
    notes: [
      'The new app opens by default, and old links are mended.',
      'Item page: imported descriptions, comments and Jira details read properly.',
    ],
  },
  {
    version: '1.0.0',
    notes: ['First live version, with the NP, NDAP and ND2 Jira projects imported.'],
  },
]

export const CURRENT: Release = RELEASES[0]!

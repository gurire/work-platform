/**
 * A made-up import bundle in the real bundle's format (schema version 1), written to a
 * temporary folder. Every name, key and sentence here is invented for the tests.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const lines = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'
const sha = (text: string) => createHash('sha256').update(text).digest('hex')

export interface FakeBundle {
  dir: string
  manifest: Record<string, unknown>
}

export function writeFakeBundle(): FakeBundle {
  const dir = mkdtempSync(join(tmpdir(), 'wm-fake-bundle-'))
  mkdirSync(join(dir, 'files'))

  const projects = [
    {
      key: 'FA',
      name: 'Fake Alpha',
      workflow: [
        { status: 'Parked', category: 'todo', order: 1, tickets: 1 },
        { status: 'Testing', category: 'doing', order: 2, tickets: 2 },
        { status: 'Closed', category: 'done', order: 3, tickets: 1 },
      ],
      customFields: [
        { name: 'Severity', type: 'select', options: ['Level 1', 'Level 2'] },
        { name: 'Start date', type: 'date' },
        { name: 'Secret note', type: 'longtext' },
      ],
      nextNumber: 41,
    },
    {
      key: 'FB2',
      name: 'Fake Beta 2',
      workflow: [
        { status: 'Study', category: 'todo', order: 1, tickets: 1 },
        { status: 'Build', category: 'todo', order: 2, tickets: 1 },
        { status: 'Signed off', category: 'done', order: 3, tickets: 1 },
        { status: 'Dropped', category: 'todo', order: 4, tickets: 1 },
      ],
      customFields: [
        { name: 'Catalogue ID', type: 'text' },
        { name: 'Source Code ', type: 'integer' },
        { name: 'Source URL (Latest Year)', type: 'url' },
        { name: 'Sector', type: 'select', options: ['Rivers', 'Roads'] },
        { name: 'Source', type: 'text' },
      ],
      nextNumber: 905,
    },
  ]

  const people = [
    { id: 'p_ann', displayName: 'Ann Example', former: false, group: 'internal' },
    { id: 'p_bob', displayName: 'Bob Sample', former: true, group: 'external' },
    { id: 'p_cy', displayName: 'Cy Placeholder', former: false, group: 'none' },
  ]

  const ticket = (over: Record<string, unknown>) => ({
    type: 'Task',
    summary: 'Invented ticket',
    statusCategory: 'todo',
    priority: 'Medium',
    resolution: null,
    assigneeId: 'p_ann',
    reporterId: 'p_bob',
    creatorId: 'p_bob',
    org: null,
    created: '2024-03-01T09:00:00Z',
    updated: '2024-03-05T10:30:00Z',
    resolved: null,
    due: null,
    parent: null,
    parentNotImported: null,
    labels: [],
    formerKeys: [],
    watchers: 0,
    descriptionWiki:
      'h2. Heading\n\nSome *bold* text for [~p_someone] and a [link|https://example.test/a].',
    customFields: {},
    links: [],
    expected: { comments: 0, attachments: 0 },
    ...over,
  })

  const tickets = [
    ticket({
      key: 'FA-1',
      project: 'FA',
      number: 1,
      type: 'Epic',
      status: 'Testing',
      statusInJira: 'Review',
      priority: 'Highest',
      org: 'Example Org',
      labels: ['alpha', 'beta'],
      due: '2024-04-01',
      customFields: {
        Severity: 'Level 1',
        'Start date': '2024-03-02',
        'Secret note': 'never imported',
      },
      links: [
        { relation: 'blocks', key: 'FA-2' },
        { relation: 'relates to', key: 'FA-3' },
        { relation: 'clones', key: 'FA-2' },
        { relation: 'relates to', key: 'FA-999' },
      ],
      external: {
        userback: {
          id: 777001,
          url: 'https://example.test/fb/777001',
          matchedBy: 'id',
          status: 'Resolved',
          present: true,
        },
      },
      expected: { comments: 2, attachments: 2 },
    }),
    ticket({
      key: 'FA-2',
      project: 'FA',
      number: 2,
      type: 'Bug',
      status: 'Closed',
      resolution: 'Done',
      resolved: '2024-03-20T12:00:00Z',
      priority: 'Low',
      links: [{ relation: 'is blocked by', key: 'FA-1' }],
    }),
    ticket({
      key: 'FA-3',
      project: 'FA',
      number: 3,
      type: 'Sub-task',
      status: 'Testing',
      parent: 'FA-1',
      priority: null,
      links: [{ relation: 'relates to', key: 'FA-1' }],
    }),
    ticket({
      key: 'FA-40',
      project: 'FA',
      number: 40,
      status: 'Parked',
      parentNotImported: 'FA-39',
      priority: 'Whenever',
    }),
    ticket({
      key: 'FB2-900',
      project: 'FB2',
      number: 900,
      type: 'Story',
      status: 'Study',
      formerKeys: ['FOLD-900'],
    }),
    ticket({
      key: 'FB2-901',
      project: 'FB2',
      number: 901,
      type: 'Sub-task',
      status: 'Build',
      parent: 'FB2-900',
      formerKeys: ['FOLD-901'],
      customFields: {
        'Catalogue ID': 'CAT-1',
        'source code': '5468',
        'Source URL (Latest Year)': 'https://example.test/data/2024.pdf#page=3',
        Sector: 'Rivers',
        Source: 'A made-up yearbook',
      },
    }),
    ticket({
      key: 'FB2-902',
      project: 'FB2',
      number: 902,
      type: 'Sub-task',
      status: 'Signed off',
      resolved: '2024-05-02T08:00:00Z',
      parent: 'FB2-900',
      formerKeys: ['FOLD-902'],
      customFields: {
        'Catalogue ID': 'CAT-2',
        'Source URL (Latest Year)': 'see the printed volume',
        Sector: 'Canals',
      },
    }),
    ticket({
      key: 'FB2-904',
      project: 'FB2',
      number: 904,
      type: 'Sub-task',
      status: 'Dropped',
      parent: 'FB2-900',
      formerKeys: ['FOLD-904'],
    }),
  ]

  const comment = (over: Record<string, unknown>) => ({
    editedById: null,
    edited: null,
    restored: false,
    ...over,
  })
  const comments = [
    comment({
      id: 'FA-1/c1',
      ticketKey: 'FA-1',
      authorId: 'p_ann',
      created: '2024-03-02T10:00:00Z',
      bodyWiki: 'First *made-up* comment.',
    }),
    comment({
      id: 'FA-1/c2',
      ticketKey: 'FA-1',
      authorId: 'p_gone',
      created: '2024-03-03T10:00:00Z',
      bodyWiki: '{code}x = 1{code}',
      editedById: 'p_ann',
      edited: '2024-03-03T11:00:00Z',
    }),
    comment({
      id: 'FA-1/r9',
      ticketKey: 'FA-1',
      authorId: 'p_bob',
      created: '2024-03-04T10:00:00Z',
      bodyWiki: 'A comment put back later.',
      restored: true,
      restoredAt: '2025-01-01T00:00:00Z',
    }),
  ]

  const history = [
    {
      id: 'FA-1/h1',
      ticketKey: 'FA-1',
      authorId: 'p_ann',
      at: '2024-03-02T09:30:00Z',
      changes: [
        { field: 'status', from: 'Parked', to: 'Testing' },
        { field: 'assignee', from: null, to: 'Ann Example' },
      ],
    },
    {
      id: 'FA-1/h2',
      ticketKey: 'FA-1',
      authorId: 'p_bob',
      at: '2024-03-04T15:45:00Z',
      changes: [{ field: 'status', from: 'Testing', to: 'Review' }],
    },
    {
      id: 'FB2-901/h1',
      ticketKey: 'FB2-901',
      authorId: 'p_cy',
      at: '2024-03-06T07:00:00Z',
      changes: [{ field: 'Sector', from: 'Roads', to: 'Rivers' }],
    },
  ]

  const worklogs = [
    {
      id: 'FA-2/w1',
      ticketKey: 'FA-2',
      authorId: 'p_ann',
      started: '2024-03-10T09:00:00Z',
      seconds: 5400,
      comment: 'Invented work',
    },
    {
      id: 'FA-2/w2',
      ticketKey: 'FA-2',
      authorId: 'p_ann',
      started: '2024-03-11T09:00:00Z',
      seconds: 95,
      comment: null,
    },
  ]

  const fileOne = 'made-up picture bytes'
  const fileTwo = 'made-up document bytes, a little longer'
  writeFileSync(join(dir, 'files', '50001'), fileOne)
  writeFileSync(join(dir, 'files', '50002'), fileTwo)
  const attachments = [
    {
      id: 50001,
      ticketKey: 'FA-1',
      name: 'picture.png',
      mime: 'image/png',
      bytes: fileOne.length,
      authorId: 'p_ann',
      created: '2024-03-02T10:05:00Z',
      isImage: true,
      file: 'files/50001', // as the real bundle writes it
    },
    {
      id: 50002,
      ticketKey: 'FA-1',
      name: 'notes/of:a meeting.docx',
      mime: 'application/zip',
      bytes: fileTwo.length,
      authorId: 'p_bob',
      created: '2024-03-02T10:06:00Z',
      isImage: false,
      file: '50002',
    },
  ]

  const data: Record<string, string> = {
    'projects.json': JSON.stringify(projects, null, 1),
    'people.json': JSON.stringify(people, null, 1),
    'tickets.jsonl': lines(tickets),
    'comments.jsonl': lines(comments),
    'history.jsonl': lines(history),
    'worklogs.jsonl': lines(worklogs),
    'attachments.jsonl': lines(attachments),
  }
  const manifest = {
    schemaVersion: '1',
    builtAt: '2026-01-01T00:00:00Z',
    timezone: 'UTC',
    projects: {
      FA: {
        tickets: 4,
        comments: 2,
        'restored comments': 1,
        'history entries': 2,
        'history changes': 3,
        worklogs: 2,
        attachments: 2,
      },
      FB2: { tickets: 4, 'history entries': 1, 'history changes': 1 },
    },
    skippedMarkedForDeletion: ['FA-39'],
    people: people.length,
    files: Object.fromEntries(Object.entries(data).map(([name, text]) => [name, sha(text)])),
  }
  for (const [name, text] of Object.entries(data)) writeFileSync(join(dir, name), text)
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1))
  return { dir, manifest }
}

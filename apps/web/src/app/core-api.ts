/**
 * The Midnight app's calls to the API. Development sign-in uses the same saved user as the
 * old screens; with Cognito configured, calls carry the ID token.
 */
import type {
  DoneOutcome,
  FieldType,
  LinkKind,
  PriorityName,
  StageType,
  TypeCounts,
} from '@wm/shared'
import { authConfig, idToken, startSignIn } from '../auth/auth'

export interface CoreStage {
  key: string
  name: string
  position: number
  type: StageType
  doneOutcome: DoneOutcome | null
  itemLimit: number | null
  targetHours: number | null
  sendBackTo: string | null
}

export interface CoreTeam {
  id: string
  key: string
  name: string
  estimateUnit: 'hours' | 'points'
  weeklyCapacity: number
  canConfigure: boolean
  canCreate: boolean
  members: { userId: string; role: string }[]
  stages: CoreStage[]
  transitions: { from: string; to: string }[]
}

export interface CoreItem {
  id: string
  key: string
  title: string
  teamId: string
  stageKey: string
  stageType: StageType
  doneOutcome: DoneOutcome | null
  assigneeId: string | null
  priority: PriorityName
  dueOn: string | null
  estimate: number | null
  labels: string[]
  projectId: string | null
  milestoneId: string | null
  parentId: string | null
  subItems: { total: number; done: number }
  fields: Record<string, unknown>
  updatedAt: string
  /** What happens next, in the owner's words. */
  nextStep: string | null
  /** The person this item is blocked on, and since when. */
  waitingOn: string | null
  waitingSince: string | null
  /** When the status was last moved or confirmed. */
  confirmedAt: string | null
}

export interface Progress {
  counts: TypeCounts
  done: number
  total: number
  percent: number
}

export interface CoreProject {
  id: string
  name: string
  colour: number
  ownerId: string
  startsOn: string | null
  endsOn: string | null
  archived: boolean
  progress?: Progress
}

export interface Milestone {
  id: string
  name: string
  dueOn: string | null
  doneOn: string | null
  left: number
  total: number
}

export interface CoreField {
  id: string
  key: string
  label: string
  type: FieldType
  options: string[]
  scope: 'library' | 'team'
  enabled: boolean
}

export interface Person {
  id: string
  name: string
  /** A name on imported things: not an account, never offered as an owner or a mention. */
  placeholder?: boolean
  former?: boolean
}

export interface Workflow {
  allowedMoves: string[]
  missing: string[]
  canForce: boolean
}

const USER_KEY = 'wm-dev-user'

export function devUser(): string {
  try {
    return localStorage.getItem(USER_KEY) ?? 'user-1'
  } catch {
    return 'user-1'
  }
}

const auth = authConfig()

const MESSAGES: Record<string, string> = {
  stage_not_empty: 'move the items out of this stage before changing its type',
  stage_types_missing: 'a team needs at least one Waiting, Doing and Done stage',
  parent_is_sub_item: 'a sub-item cannot have sub-items of its own',
  parent_other_team: 'a sub-item must be in the same team as its parent',
  parent_other_project: 'a sub-item must be in the same project as its parent',
  waiting_on_owner: 'an item cannot wait on its own owner',
  milestone_not_in_project: 'pick a milestone from this item’s project',
  sub_item_follows_parent: 'a sub-item always stays in its parent’s project',
  too_many_fields: 'a team can have at most 25 fields of its own',
  too_many_stages: 'a team can have at most 30 stages',
  field_exists: 'a field with that name already exists',
  unknown_field: 'this team does not have that field switched on',
  link_exists: 'these two items are already linked that way',
  link_to_self: 'an item cannot be linked to itself',
  unknown_item: 'no item with that key (or it is in a team you cannot see)',
  too_many_links: 'an item can have at most 50 links',
  too_many_views: 'you can save at most 50 views',
  email_in_use: 'someone with that email is already here',
  team_exists: 'a team with that key already exists',
  last_admin: 'there must always be at least one org admin',
  invite_failed: 'the invitation could not be sent; try again in a minute',
  no_email: 'this person has no email address to invite',
  not_invited: 'you have not been invited to the Work Platform',
  bad_field_value: 'that value does not fit the field',
  options_required: 'add at least one option',
  not_allowed: 'that move is not allowed from this stage',
  requirements_missing: 'finish the stage’s requirements first',
  forbidden: 'you do not have permission to do that',
  not_found: 'that could not be found',
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let identity: Record<string, string> = { 'x-dev-user': devUser() }
  if (auth) {
    const token = await idToken(auth)
    if (!token) {
      void startSignIn(auth)
      throw new Error('you are not signed in')
    }
    identity = { authorization: `Bearer ${token}` }
  }
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      ...init,
      headers: {
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...identity,
      },
    })
  } catch {
    throw new Error('the server could not be reached')
  }
  if (!response.ok) {
    let body: { error?: string; missing?: string[] } = {}
    try {
      body = (await response.json()) as typeof body
    } catch {
      // No readable body.
    }
    const base =
      (body.error && MESSAGES[body.error]) ?? body.error ?? `the server answered ${response.status}`
    throw new Error(body.missing?.length ? `${base}: ${body.missing.join(', ')}` : base)
  }
  return (await response.json()) as T
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
})
const enc = encodeURIComponent

export const coreApi = {
  me: () => request<{ id: string; name: string }>('/me'),
  people: () => request<{ people: Person[] }>('/people').then((b) => b.people),
  teams: () => request<{ teams: CoreTeam[] }>('/core/teams').then((b) => b.teams),
  teamItems: (teamId: string) =>
    request<{ items: CoreItem[] }>(`/core/teams/${enc(teamId)}/items`).then((b) => b.items),
  item: (idOrKey: string) =>
    request<{ item: CoreItem; subItems: CoreItem[] }>(`/core/items/${enc(idOrKey)}`),
  myItems: () => request<{ items: CoreItem[] }>('/core/me/items').then((b) => b.items),
  projects: () => request<{ projects: CoreProject[] }>('/core/projects').then((b) => b.projects),
  project: (id: string) =>
    request<{
      project: CoreProject & { canEdit: boolean }
      progress: Progress
      milestones: Milestone[]
      items: CoreItem[]
    }>(`/core/projects/${enc(id)}`),
  createProject: (name: string, colour: number) =>
    request<{ project: CoreProject }>('/core/projects', json('POST', { name, colour })),
  addMilestone: (projectId: string, name: string, dueOn: string | null) =>
    request<{ id: string }>(
      `/core/projects/${enc(projectId)}/milestones`,
      json('POST', { name, dueOn }),
    ),
  createItem: (body: {
    teamId: string
    title: string
    stageKey?: string
    projectId?: string | null
    parentId?: string | null
  }) => request<{ item: CoreItem }>('/core/items', json('POST', body)).then((b) => b.item),
  plan: (
    id: string,
    body: {
      projectId?: string | null
      milestoneId?: string | null
      dueOn?: string | null
      estimate?: number | null
      labels?: string[]
    },
  ) =>
    request<{ item: CoreItem }>(`/core/items/${enc(id)}/plan`, json('PATCH', body)).then(
      (b) => b.item,
    ),
  editItem: (
    id: string,
    body: { title?: string; statusId?: string; assigneeId?: string | null; priority?: number },
  ) => request<unknown>(`/items/${enc(id)}`, json('PATCH', body)),
  workflow: (id: string) => request<Workflow>(`/items/${enc(id)}/workflow`),
  addStage: (teamId: string, name: string, type: StageType) =>
    request<{ key: string }>(`/core/teams/${enc(teamId)}/stages`, json('POST', { name, type })),
  editStage: (
    teamId: string,
    key: string,
    body: { name?: string; type?: StageType; doneOutcome?: DoneOutcome },
  ) => request<unknown>(`/core/teams/${enc(teamId)}/stages/${enc(key)}`, json('PATCH', body)),
  setTransitions: (teamId: string, transitions: { from: string; to: string }[]) =>
    request<unknown>(`/core/teams/${enc(teamId)}/transitions`, json('PUT', { transitions })),
  fields: (teamId: string) =>
    request<{ fields: CoreField[] }>(`/core/teams/${enc(teamId)}/fields`).then((b) => b.fields),
  setField: (teamId: string, fieldId: string, enabled: boolean) =>
    request<unknown>(`/core/teams/${enc(teamId)}/fields/${enc(fieldId)}`, json('PUT', { enabled })),
  addField: (teamId: string, label: string, type: FieldType, options: string[]) =>
    request<unknown>(`/core/teams/${enc(teamId)}/fields`, json('POST', { label, type, options })),
}

/* Phase 3: working together */

export interface CommentView {
  id: string
  authorId: string
  body: string | null
  internal: boolean
  createdAt: string
  editedAt: string | null
  deletedAt: string | null
  canEdit: boolean
  canDelete: boolean
  /** Brought in from another tool: read-only. */
  imported?: boolean
}

export interface ReviewRound {
  id: string
  number: number
  stageKey: string
  requestedBy: string
  openedAt: string
  state: 'open' | 'approved' | 'changes_requested' | 'withdrawn'
  reviewers: {
    userId: string
    verdict: 'approved' | 'changes_requested' | null
    comment: string | null
    at: string | null
  }[]
}

export interface Reviews {
  reviewStage: { stageKey: string; sendBackTo: string } | null
  approved: boolean
  canOpen: boolean
  canVerdict: boolean
  canWithdraw: boolean
  rounds: ReviewRound[]
}

export interface RunView {
  number: number
  startedAt: string
  startedBy: 'schedule' | 'manual'
  starterId: string | null
  startStage: string
  endedAt: string | null
  outcome: 'completed' | 'cancelled' | null
  fieldValues: {
    fields?: Record<string, unknown>
    dueOn?: string | null
    estimate?: number | null
    ownerId?: string | null
  } | null
  passes: { stageKey: string; ownerId: string | null; enteredAt: string; leftAt: string | null }[]
  comments: number
}

export interface ScheduleView {
  rule: import('@wm/shared').ScheduleRule
  text: string
  startStage: string
  ownerId: string | null
  nextAt: string
  waitingForOpenRun?: boolean
}

export interface Attachment {
  id: string
  name: string
  contentType: string
  size: number
  uploadedBy: string
  createdAt: string
}

export interface InboxEntry {
  id: string
  kind: string
  /** Null for request notices, which point at a request rather than an item. */
  itemId: string | null
  requestId?: string | null
  itemKey: string
  itemTitle: string
  actorId: string | null
  excerpt: string | null
  createdAt: string
  read: boolean
}

export interface SearchResult {
  id: string
  key: string
  title: string
  teamId: string
  stageKey: string
  matched: 'title' | 'comment'
  snippet: string | null
}

const pictureCache = new Map<string, Promise<string>>()

/** A short-lived address for a file, or null where the server streams files itself. */
async function signedLink(
  attachmentId: string,
  use: 'download' | 'picture',
): Promise<{ url: string; expiresIn: number } | null> {
  try {
    const link = await request<{ url: string | null; expiresIn: number }>(
      `/core/attachments/${enc(attachmentId)}/link?for=${use}`,
    )
    return link.url ? { url: link.url, expiresIn: link.expiresIn } : null
  } catch {
    return null
  }
}

export const workApi = {
  comments: (id: string) =>
    request<{ canComment: boolean; comments: CommentView[] }>(`/items/${enc(id)}/comments`),
  addComment: (id: string, body: string) =>
    request<{ comments: CommentView[] }>(
      `/items/${enc(id)}/comments`,
      json('POST', { body, internal: false }),
    ),
  deleteComment: (commentId: string) =>
    request<unknown>(`/comments/${enc(commentId)}`, { method: 'DELETE' }),
  reviews: (id: string) => request<Reviews>(`/items/${enc(id)}/reviews`),
  openReview: (id: string, reviewers: string[]) =>
    request<Reviews>(`/items/${enc(id)}/reviews`, json('POST', { reviewers })),
  verdict: (roundId: string, verdict: 'approved' | 'changes_requested', comment: string) =>
    request<Reviews>(
      `/reviews/${enc(roundId)}/verdict`,
      json('POST', comment.trim() ? { verdict, comment } : { verdict }),
    ),
  description: (id: string) =>
    request<{ description: string | null }>(`/core/items/${enc(id)}/description`).then(
      (b) => b.description,
    ),
  setDescription: (id: string, description: string) =>
    request<unknown>(`/core/items/${enc(id)}/description`, json('PUT', { description })),
  runs: (id: string) =>
    request<{ schedule: ScheduleView | null; runs: RunView[] }>(`/core/items/${enc(id)}/runs`),
  setSchedule: (
    id: string,
    rule: import('@wm/shared').ScheduleRule | null,
    startStage?: string,
    ownerId?: string | null,
  ) =>
    request<unknown>(
      `/core/items/${enc(id)}/schedule`,
      json('PUT', rule ? { rule, startStage, ownerId: ownerId ?? null } : { rule: null }),
    ),
  startRun: (id: string) =>
    request<{ number: number }>(`/core/items/${enc(id)}/runs`, json('POST', {})),
  attachments: (id: string) =>
    request<{ attachments: Attachment[] }>(`/core/items/${enc(id)}/attachments`).then(
      (b) => b.attachments,
    ),
  upload: async (id: string, file: File) => {
    const identity: Record<string, string> = auth
      ? { authorization: `Bearer ${(await idToken(auth)) ?? ''}` }
      : { 'x-dev-user': devUser() }
    const res = await fetch(
      `/api/core/items/${enc(id)}/attachments?name=${enc(file.name)}&type=${enc(file.type || 'application/octet-stream')}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', ...identity },
        body: file,
      },
    )
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      throw new Error(
        body.error === 'file_type_not_allowed'
          ? 'only pictures, documents, PDFs and spreadsheets can be attached'
          : body.error === 'file_too_large'
            ? 'files can be up to 25 MB'
            : (body.error ?? `upload failed (${res.status})`),
      )
    }
  },
  download: async (attachment: Attachment) => {
    // Where storage hands out signed addresses, the browser fetches the file from there.
    const link = await signedLink(attachment.id, 'download')
    if (link) {
      const a = document.createElement('a')
      a.href = link.url
      a.rel = 'noreferrer'
      a.click()
      return
    }
    const identity: Record<string, string> = auth
      ? { authorization: `Bearer ${(await idToken(auth)) ?? ''}` }
      : { 'x-dev-user': devUser() }
    const res = await fetch(`/api/core/attachments/${enc(attachment.id)}/content`, {
      headers: identity,
    })
    if (!res.ok) throw new Error('the file could not be downloaded')
    const url = URL.createObjectURL(await res.blob())
    const a = document.createElement('a')
    a.href = url
    a.download = attachment.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  },
  /** A picture's bytes as an address an <img> can show. Fetched once, then kept for the visit. */
  pictureUrl: (attachment: Attachment): Promise<string> => {
    const cached = pictureCache.get(attachment.id)
    if (cached) return cached
    const loading = (async () => {
      const link = await signedLink(attachment.id, 'picture')
      if (link) {
        // The address stops working after a while: forget it a little before then.
        setTimeout(
          () => pictureCache.delete(attachment.id),
          Math.max(30, link.expiresIn - 60) * 1000,
        )
        return link.url
      }
      const identity: Record<string, string> = auth
        ? { authorization: `Bearer ${(await idToken(auth)) ?? ''}` }
        : { 'x-dev-user': devUser() }
      const res = await fetch(`/api/core/attachments/${enc(attachment.id)}/content`, {
        headers: identity,
      })
      if (!res.ok) throw new Error('the picture could not be loaded')
      return URL.createObjectURL(await res.blob())
    })()
    pictureCache.set(attachment.id, loading)
    loading.catch(() => pictureCache.delete(attachment.id))
    return loading
  },
  removeAttachment: (attachmentId: string) =>
    request<unknown>(`/core/attachments/${enc(attachmentId)}`, { method: 'DELETE' }),
  inbox: () => request<{ unread: number; entries: InboxEntry[] }>('/inbox'),
  markRead: (ids?: string[]) => request<unknown>('/inbox/read', json('POST', ids ? { ids } : {})),
  search: (q: string) =>
    request<{ results: SearchResult[] }>(`/core/search?q=${enc(q)}`).then((b) => b.results),
}

/* Phase 4: views, intake and live updates */

export interface CalendarData {
  items: {
    id: string
    key: string
    title: string
    teamId: string
    dueOn: string
    stageType: import('@wm/shared').StageType
    assigneeId: string | null
    projectId: string | null
  }[]
  milestones: { id: string; name: string; dueOn: string; projectId: string; projectName: string }[]
}

export interface WorkloadData {
  weekStarts: string[]
  people: {
    id: string
    name: string
    teams: string[]
    unit: string
    capacity: number
    weeks: { load: number; items: number }[]
  }[]
}

export interface DashboardData {
  tiles: { open: number; inReview: number; doneThisWeek: number; stuck: number }
  projects: { id: string; name: string; colour: number; progress: Progress }[]
  people: { id: string; name: string; waiting: number; doing: number; review: number }[]
  stuck: {
    id: string
    key: string
    title: string
    teamId: string
    stageKey: string
    assigneeId: string | null
    days: number
  }[]
}

export interface FormQuestion {
  key: string
  label: string
  type: 'short_text' | 'long_text' | 'date' | 'pick_one'
  required: boolean
  options?: string[]
}

export interface IntakeForm {
  id: string
  teamId: string
  teamName: string
  name: string
  intro: string | null
  questions: FormQuestion[]
  startStage: string
}

export interface RequestView {
  id: string
  formId: string
  formName: string
  teamId: string
  requesterId: string
  title: string
  answers: { label: string; value: string }[]
  status: 'new' | 'needs_info' | 'accepted' | 'declined'
  note: string | null
  itemKey: string | null
  createdAt: string
  updatedAt: string
}

const q = (params: Record<string, string | number | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${enc(String(v))}`)
    .join('&')

export const viewsApi = {
  calendar: (from: string, to: string, teamId?: string) =>
    request<CalendarData>(`/core/calendar?${q({ from, to, teamId })}`),
  workload: (teamId?: string, weeks = 4) =>
    request<WorkloadData>(`/core/workload?${q({ teamId, weeks })}`),
  dashboard: (teamId?: string) => request<DashboardData>(`/core/dashboard?${q({ teamId })}`),
  forms: () => request<{ forms: IntakeForm[] }>('/core/forms').then((b) => b.forms),
  createForm: (
    teamId: string,
    body: {
      name: string
      intro?: string
      questions: Omit<FormQuestion, 'key'>[]
      startStage: string
    },
  ) => request<{ id: string }>(`/core/teams/${enc(teamId)}/forms`, json('POST', body)),
  submit: (formId: string, title: string, answers: Record<string, string>) =>
    request<{ id: string }>(
      `/core/forms/${enc(formId)}/requests`,
      json('POST', { title, answers }),
    ),
  teamRequests: (teamId: string) =>
    request<{ requests: RequestView[] }>(`/core/teams/${enc(teamId)}/requests`).then(
      (b) => b.requests,
    ),
  myRequests: () =>
    request<{ requests: RequestView[] }>('/core/me/requests').then((b) => b.requests),
  accept: (id: string, projectId: string | null) =>
    request<{ itemKey: string }>(`/core/requests/${enc(id)}/accept`, json('POST', { projectId })),
  ask: (id: string, note: string) =>
    request<unknown>(`/core/requests/${enc(id)}/ask`, json('POST', { note })),
  decline: (id: string, note: string) =>
    request<unknown>(`/core/requests/${enc(id)}/decline`, json('POST', { note })),
}

/** The address of the live channel, with this person's sign-in. */
export async function liveUrl(): Promise<string> {
  const base = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`
  if (auth) return `${base}?token=${enc((await idToken(auth)) ?? '')}`
  return `${base}?user=${enc(devUser())}`
}

/* ---------- Commitments: next step, waiting-on, freshness, decisions ---------- */

export interface Decision {
  id: string
  itemId: string
  itemKey: string
  itemTitle: string
  title: string
  reason: string | null
  decidedBy: string
  decidedOn: string
}

export const commitApi = {
  commitment: (itemId: string, body: { nextStep?: string | null; waitingOn?: string | null }) =>
    request<{ item: CoreItem }>(`/core/items/${enc(itemId)}/commitment`, json('PATCH', body)),
  confirm: (itemId: string) =>
    request<{ item: CoreItem }>(`/core/items/${enc(itemId)}/confirm`, { method: 'POST' }),
  waitingOnMe: () => request<{ items: CoreItem[] }>('/core/me/waiting').then((b) => b.items),
  decisions: (itemId: string) =>
    request<{ decisions: Decision[]; canAdd: boolean }>(`/core/items/${enc(itemId)}/decisions`),
  addDecision: (itemId: string, body: { title: string; reason?: string; decidedBy?: string }) =>
    request<{ decision: Decision }>(`/core/items/${enc(itemId)}/decisions`, json('POST', body)),
  removeDecision: (id: string) =>
    request<{ ok: boolean }>(`/core/decisions/${enc(id)}`, { method: 'DELETE' }),
  projectDecisions: (projectId: string) =>
    request<{ decisions: Decision[] }>(`/core/projects/${enc(projectId)}/decisions`).then(
      (b) => b.decisions,
    ),
}

/* ---------- Weekly briefing and capacity ---------- */

export interface Briefing {
  scope: { kind: 'project' | 'team'; id: string; name: string }
  from: string
  to: string
  status: 'on_track' | 'needs_attention' | 'at_risk'
  counts: {
    open: number
    finished: number
    cancelled: number
    moved: number
    added: number
    overdue: number
    dueSoon: number
    stale: number
    waiting: number
  }
  progress: Progress
  finished: CoreItem[]
  moved: CoreItem[]
  overdue: CoreItem[]
  dueSoon: CoreItem[]
  stale: CoreItem[]
  waiting: CoreItem[]
  decisions: {
    id: string
    itemKey: string
    title: string
    reason: string | null
    decidedBy: string
    decidedOn: string
  }[]
}

export interface Capacity {
  ownerId: string
  weekStart: string
  load: number
  capacity: number
  unit: 'hours' | 'points'
  over: number
  items: number
}

export const briefApi = {
  briefing: (scope: { kind: 'project' | 'team'; id: string }) =>
    request<Briefing>(
      `/core/briefing?${scope.kind === 'project' ? 'projectId' : 'teamId'}=${enc(scope.id)}`,
    ),
  capacity: (itemId: string) =>
    request<{ capacity: Capacity | null }>(`/core/items/${enc(itemId)}/capacity`).then(
      (b) => b.capacity,
    ),
}

/** One page of the Items list, with the counts the status strip and the filters show. */
export interface ItemList {
  items: CoreItem[]
  total: number
  page: number
  pages: number
  pageSize: number
  strip: TypeCounts
  facets: Record<'team' | 'owner' | 'priority' | 'project' | 'label', Record<string, number>>
  missingIds: string[]
  /** Fields switched on in the teams the reader can see, merged by key. */
  fields: ListField[]
  /** Counts per option for each pick and person field. */
  fieldFacets: Record<string, Record<string, number>>
}

export interface ListField {
  key: string
  label: string
  type: FieldType
  options: string[]
  teamIds: string[]
}

export const fieldsApi = {
  /** Saves field values on an item; an empty value clears the field. */
  set: (itemId: string, values: Record<string, unknown>) =>
    request<{ fields: Record<string, unknown> }>(
      `/core/items/${enc(itemId)}/fields`,
      json('PATCH', { values }),
    ),
}

export const listApi = {
  /** `query` is a filter query string as built by itemFiltersToQuery. */
  items: (query: string) => request<ItemList>(`/core/items${query ? `?${query}` : ''}`),
  /** Downloads the whole view as a CSV file; resolves with how many items matched. */
  exportCsv: async (query: string): Promise<{ total: number }> => {
    const identity: Record<string, string> = auth
      ? { authorization: `Bearer ${(await idToken(auth)) ?? ''}` }
      : { 'x-dev-user': devUser() }
    const res = await fetch(`/api/core/items-export${query ? `?${query}` : ''}`, {
      headers: identity,
    })
    if (!res.ok) throw new Error('the view could not be exported')
    const url = URL.createObjectURL(await res.blob())
    const a = document.createElement('a')
    a.href = url
    a.download = `work-platform-view-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    return { total: Number(res.headers.get('x-total-count') ?? 0) }
  },
}

export interface ActivityEntry {
  id: string
  at: string
  actorId: string | null
  kind: 'created' | 'moved' | 'changed'
  /** For a change: the built-in property, or `field:<key>` for a team or library field. */
  field?: string
  label?: string
  type?: FieldType
  before?: unknown
  after?: unknown
  moveKind?: string
  reason?: string | null
  /** History brought in from another tool, shown as it was written there. */
  imported?: boolean
}

export interface ImportedInfo {
  source: string | null
  details: {
    type: string | null
    priority: string | null
    resolution: string | null
    resolvedAt: string | null
    statusThere: string | null
    reporterId: string | null
    creatorId: string | null
    createdAt: string
    updatedAt: string
    watchers: number | null
    parentNotImported: string | null
  } | null
  formerKeys: string[]
  external: {
    system: string
    id: string
    url: string | null
    status: string | null
    present: boolean | null
    matchedBy: string | null
  }[]
  worklogs: {
    id: string
    authorId: string | null
    startedAt: string
    minutes: number
    note: string | null
  }[]
  totalMinutes: number
}

export const importedApi = {
  get: (itemId: string) => request<ImportedInfo>(`/core/items/${enc(itemId)}/imported`),
}

export const activityApi = {
  list: (itemId: string) =>
    request<{ entries: ActivityEntry[]; total: number; milestones: Record<string, string> }>(
      `/core/items/${enc(itemId)}/activity`,
    ),
}

export interface ItemLink {
  id: string
  kind: LinkKind
  direction: 'out' | 'in'
  /** The link as it reads from this item: "Split into", "Split from"… */
  label: string
  item: { id: string; key: string; title: string; teamId: string; stageType: StageType }
}

export const linksApi = {
  list: (itemId: string) =>
    request<{ links: ItemLink[]; hidden: number; canEdit: boolean }>(
      `/core/items/${enc(itemId)}/links`,
    ),
  add: (itemId: string, kind: LinkKind, to: string) =>
    request<{ id: string }>(`/core/items/${enc(itemId)}/links`, json('POST', { kind, to })),
  remove: (linkId: string) => request<unknown>(`/core/links/${enc(linkId)}`, { method: 'DELETE' }),
}

export interface SavedView {
  id: string
  name: string
  query: string
  shared: boolean
  ownerId: string
  mine: boolean
}

export const savedViewsApi = {
  list: () => request<{ views: SavedView[] }>('/core/saved-views').then((b) => b.views),
  save: (name: string, query: string, shared: boolean) =>
    request<{ id: string }>('/core/saved-views', json('POST', { name, query, shared })),
  remove: (id: string) => request<unknown>(`/core/saved-views/${enc(id)}`, { method: 'DELETE' }),
}

export interface BulkResult {
  changed: number
  unchanged: number
  skipped: { id: string; key: string | null; reason: string }[]
}

export const bulkApi = {
  apply: (
    ids: string[],
    set: {
      assigneeId?: string | null
      priority?: number
      dueOn?: string | null
      addLabels?: string[]
      removeLabels?: string[]
    },
  ) => request<BulkResult>('/core/items/bulk', json('POST', { ids, set })),
}

export interface AdminPerson {
  id: string
  name: string
  email: string | null
  orgRole: string
  signedIn: boolean
  teams: { teamId: string; role: string }[]
}

export interface AdminTeam {
  id: string
  key: string
  name: string
  isPrivate: boolean
}

/** People and teams, for org admins. */
export const adminApi = {
  overview: () => request<{ people: AdminPerson[]; teams: AdminTeam[] }>('/core/admin/people'),
  addPerson: (name: string, email: string, orgRole: string) =>
    request<{ id: string; invitation: string }>(
      '/core/admin/people',
      json('POST', { name, email, orgRole }),
    ),
  editPerson: (id: string, change: { name?: string; orgRole?: string }) =>
    request<unknown>(`/core/admin/people/${enc(id)}`, json('PATCH', change)),
  invite: (id: string) =>
    request<{ invitation: string }>(`/core/admin/people/${enc(id)}/invite`, json('POST', {})),
  addTeam: (key: string, name: string, isPrivate: boolean) =>
    request<{ id: string }>('/core/admin/teams', json('POST', { key, name, isPrivate })),
  setMember: (teamId: string, userId: string, role: string) =>
    request<unknown>(
      `/core/admin/teams/${enc(teamId)}/members/${enc(userId)}`,
      json('PUT', { role }),
    ),
  removeMember: (teamId: string, userId: string) =>
    request<unknown>(`/core/admin/teams/${enc(teamId)}/members/${enc(userId)}`, {
      method: 'DELETE',
    }),
}

/* ---------- Dashboards people build (docs/dashboards-plan.md) ---------- */

export type WidgetKindName = 'number' | 'breakdown' | 'pivot' | 'list' | 'created_done' | 'trend'

export interface WidgetSettings {
  by?: string
  chart?: 'pie' | 'bars' | 'columns'
  rows?: string
  cols?: string
  period?: 'week' | 'month'
  span?: number
  date?: 'created' | 'done' | 'due'
  cumulative?: boolean
}

/** One line of a chart over time: a count for each period, and the items behind each. */
export interface Series {
  value: string
  label: string
  total: number
  counts: number[]
  queries: (string | null)[]
}

export interface Bucket {
  value: string
  label: string
  count: number
  /** The Items list filter for this slice; null when it cannot be opened as one. */
  query: string | null
}

export interface WidgetData {
  total: number
  query: string
  buckets?: Bucket[]
  cols?: { value: string; label: string; total: number; query: string | null }[]
  rows?: {
    value: string
    label: string
    total: number
    query: string | null
    cells: { count: number; query: string | null }[]
  }[]
  items?: {
    key: string
    title: string
    stage: string
    stageType: StageType
    owner: string | null
  }[]
  period?: 'week' | 'month'
  periods?: { key: string; label: string }[]
  series?: Series[]
}

export interface Widget {
  id: string
  title: string
  kind: WidgetKindName | string
  width: number
  query: string
  settings: WidgetSettings
  data?: WidgetData
  /** Why it shows nothing: usually a field this reader cannot see. */
  unavailable?: string
}

export interface DashboardSummary {
  id: string
  name: string
  shared: boolean
  mine: boolean
  owner: string
  widgets: number
  canEdit: boolean
}

export interface DashboardView {
  id: string
  name: string
  shared: boolean
  mine: boolean
  canEdit: boolean
  canCopy?: boolean
  widgets: Widget[]
}

export const dashboardsApi = {
  list: () => request<{ canCreate: boolean; dashboards: DashboardSummary[] }>('/core/dashboards'),
  fields: () =>
    request<{ fields: { value: string; label: string }[] }>('/core/dashboard-fields').then(
      (b) => b.fields,
    ),
  get: (id: string) => request<DashboardView>(`/core/dashboards/${enc(id)}`),
  create: (name: string) => request<{ id: string }>('/core/dashboards', json('POST', { name })),
  update: (id: string, change: { name?: string; shared?: boolean }) =>
    request<unknown>(`/core/dashboards/${enc(id)}`, json('PATCH', change)),
  remove: (id: string) => request<unknown>(`/core/dashboards/${enc(id)}`, { method: 'DELETE' }),
  addWidget: (
    id: string,
    widget: {
      title: string
      kind: WidgetKindName
      width: number
      query: string
      settings: WidgetSettings
    },
  ) => request<{ id: string }>(`/core/dashboards/${enc(id)}/widgets`, json('POST', widget)),
  updateWidget: (
    id: string,
    change: { title?: string; width?: number; settings?: WidgetSettings },
  ) => request<unknown>(`/core/dashboard-widgets/${enc(id)}`, json('PATCH', change)),
  removeWidget: (id: string) =>
    request<unknown>(`/core/dashboard-widgets/${enc(id)}`, { method: 'DELETE' }),
  /** A private copy of a dashboard, with the same widgets. */
  copy: (id: string) =>
    request<{ id: string; name: string }>(`/core/dashboards/${enc(id)}/copy`, { method: 'POST' }),
  /** Saves the order of the widgets: every widget id, once. */
  reorder: (id: string, ids: string[]) =>
    request<unknown>(`/core/dashboards/${enc(id)}/order`, json('PUT', { ids })),
}

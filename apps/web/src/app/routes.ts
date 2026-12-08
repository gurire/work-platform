/**
 * Addresses of the Midnight app. They live under #/m/ while the old screens still answer the
 * other addresses; once the new pages are complete the /m prefix goes.
 */
export type MRoute =
  | { page: 'home' }
  | { page: 'inbox' }
  | { page: 'project'; id: string }
  | { page: 'team'; id: string }
  | { page: 'item'; key: string }
  /** Every item, filtered; `query` is the filter state (packages/shared item-filters). */
  | { page: 'items'; query: string }
  | { page: 'plan' }
  | { page: 'dashboard' }
  /** One dashboard somebody built. */
  | { page: 'board'; id: string }
  | { page: 'requests' }
  | { page: 'settings'; teamId?: string }
  | { page: 'kit' }
  /** People and teams, for org admins. */
  | { page: 'admin' }
  | { page: 'not-found'; path: string }

export const PREFIX = '#/m'

export function isMidnightHash(hash: string): boolean {
  return hash === PREFIX || hash.startsWith(`${PREFIX}/`)
}

/**
 * Where an address should really go. The new app is the default: the plain site address opens
 * its home page. An address typed without the slash after "#" (#m/items/DATA-1) is mended. The
 * old screens keep answering their own addresses until they are removed.
 */
export function landingHash(hash: string): string {
  if (hash === '' || hash === '#' || hash === '#/') return `${PREFIX}/home`
  if (hash === '#m' || hash.startsWith('#m/')) return `#/${hash.slice(1)}`
  return hash
}

const ITEM_KEY = /^[A-Z][A-Z0-9]{1,5}-\d+$/

export function parseMRoute(hash: string): MRoute {
  const whole = hash.startsWith(PREFIX) ? hash.slice(PREFIX.length) : hash.replace(/^#/, '')
  const mark = whole.indexOf('?')
  const path = mark < 0 ? whole : whole.slice(0, mark)
  const query = mark < 0 ? '' : whole.slice(mark + 1)
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
  const [first, second] = parts
  if (!first || first === 'home') return { page: 'home' }
  if (parts.length === 1) {
    if (
      first === 'inbox' ||
      first === 'plan' ||
      first === 'dashboard' ||
      first === 'requests' ||
      first === 'admin' ||
      first === 'kit'
    ) {
      return { page: first }
    }
    if (first === 'settings') return { page: 'settings' }
    if (first === 'items') return { page: 'items', query }
  }
  if (parts.length === 2 && second) {
    if (first === 'projects') return { page: 'project', id: second }
    if (first === 'dashboards') return { page: 'board', id: second }
    if (first === 'teams') return { page: 'team', id: second }
    if (first === 'items' && ITEM_KEY.test(second)) return { page: 'item', key: second }
    if (first === 'settings') return { page: 'settings', teamId: second }
  }
  return { page: 'not-found', path }
}

export function hrefFor(route: MRoute): string {
  switch (route.page) {
    case 'home':
      return `${PREFIX}/home`
    case 'project':
      return `${PREFIX}/projects/${encodeURIComponent(route.id)}`
    case 'team':
      return `${PREFIX}/teams/${encodeURIComponent(route.id)}`
    case 'board':
      return `${PREFIX}/dashboards/${encodeURIComponent(route.id)}`
    case 'item':
      return `${PREFIX}/items/${route.key}`
    case 'items':
      return route.query ? `${PREFIX}/items?${route.query}` : `${PREFIX}/items`
    case 'settings':
      return route.teamId
        ? `${PREFIX}/settings/${encodeURIComponent(route.teamId)}`
        : `${PREFIX}/settings`
    case 'not-found':
      return `${PREFIX}/home`
    default:
      return `${PREFIX}/${route.page}`
  }
}

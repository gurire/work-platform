/**
 * A long address shortened in the middle, so the site and the end of the path both stay
 * readable: "github.com/gurire/…/pull/43".
 */
export function shortUrl(url: string, max = 40): string {
  const bare = url.replace(/^https?:\/\//, '').replace(/\/$/, '')
  if (bare.length <= max) return bare
  const slash = bare.indexOf('/')
  const host = slash < 0 ? bare : bare.slice(0, slash)
  const rest = slash < 0 ? '' : bare.slice(slash + 1)
  const room = max - host.length - 3
  // A very long host, or nothing after it: keep both ends of the whole address.
  if (room < 6 || rest === '') {
    const keep = Math.max(4, Math.floor((max - 1) / 2))
    return `${bare.slice(0, keep)}…${bare.slice(-keep)}`
  }
  const tail = rest.slice(-room)
  const cut = tail.indexOf('/')
  // Prefer to start the tail at a path boundary when that keeps most of it.
  const neat = cut > 0 && cut < tail.length / 2 ? tail.slice(cut + 1) : tail
  return `${host}/…/${neat}`
}

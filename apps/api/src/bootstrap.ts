/**
 * The first org admin (specs/people-admin.md, DRAFT). A new production database has no people,
 * so nobody could be let in to add the first one. When the database has no users at all and
 * WM_FIRST_ADMIN_EMAIL is set, that person is added as org admin and invited. It never runs
 * again once anyone exists.
 */
import { randomUUID } from 'node:crypto'
import type { Db } from './db/db.js'
import type { Inviter, InviteResult } from './invites.js'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** "asha.rao@example.org" becomes "Asha Rao" until the person corrects it. */
export function nameFromEmail(email: string): string {
  const words = (email.split('@')[0] ?? '').split(/[._+-]+/).filter(Boolean)
  const name = words.map((w) => (w[0]?.toUpperCase() ?? '') + w.slice(1)).join(' ')
  return name || email
}

export async function ensureFirstAdmin(
  db: Db,
  email: string | undefined,
  invite: Inviter,
): Promise<{ created: boolean; invite?: InviteResult }> {
  const address = email?.trim().toLowerCase()
  if (!address || !EMAIL.test(address)) return { created: false }
  const [row] = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM users WHERE kind = 'person'",
  )
  if ((row?.n ?? 0) > 0) return { created: false }
  await db.query('INSERT INTO users (id, name, org_role, email) VALUES ($1, $2, $3, $4)', [
    randomUUID(),
    nameFromEmail(address),
    'org_admin',
    address,
  ])
  return { created: true, invite: await invite(address) }
}

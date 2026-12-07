/**
 * People and teams, for org admins (specs/people-admin.md, DRAFT; specs/sign-in.md 1.2, 2.4).
 * Adding a person creates the Work Platform user and sends the sign-in invitation together.
 */
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { OrgRole, TeamRole, UserPrincipal } from '@wm/shared'
import type { Db } from '../db/db.js'
import type { Inviter } from '../invites.js'
import { resolvePrincipal } from '../principal.js'
import { audit } from './items.js'

const ORG_ROLES: OrgRole[] = ['org_admin', 'member', 'viewer']
const TEAM_ROLES: TeamRole[] = ['admin', 'member']

export function registerAdminRoutes(
  app: FastifyInstance,
  { db, devAuth, invite }: { db: Db; devAuth: boolean; invite: Inviter },
): void {
  /** Only org admins manage people and teams; everyone else gets 403. */
  async function admin(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<UserPrincipal | null> {
    const principal = await resolvePrincipal(db, request, devAuth)
    if (!principal) {
      void reply.code(401).send({ error: 'unauthenticated' })
      return null
    }
    if (principal.orgRole !== 'org_admin') {
      void reply.code(403).send({ error: 'forbidden' })
      return null
    }
    return principal
  }
  const adminCount = async () =>
    (
      await db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM users WHERE org_role = 'org_admin'",
      )
    )[0]?.n ?? 0

  app.get('/core/admin/people', async (request, reply) => {
    if (!(await admin(request, reply))) return
    const users = await db.query<{
      id: string
      name: string
      email: string | null
      org_role: OrgRole
      signed_in: boolean
    }>(
      `SELECT id, name, email, org_role, auth_subject IS NOT NULL AS signed_in
       FROM users WHERE kind = 'person' ORDER BY lower(name)`,
    )
    const members = await db.query<{ user_id: string; team_id: string; role: TeamRole }>(
      'SELECT user_id, team_id, role FROM team_members ORDER BY team_id',
    )
    const teams = await db.query<{ id: string; key: string; name: string; is_private: boolean }>(
      'SELECT id, key, name, is_private FROM teams ORDER BY lower(name)',
    )
    return {
      people: users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        orgRole: u.org_role,
        // True once the person has signed in at least once with this email.
        signedIn: u.signed_in,
        teams: members
          .filter((m) => m.user_id === u.id)
          .map((m) => ({ teamId: m.team_id, role: m.role })),
      })),
      teams: teams.map((t) => ({ id: t.id, key: t.key, name: t.name, isPrivate: t.is_private })),
    }
  })

  app.post<{ Body: { name: string; email: string; orgRole: OrgRole } }>(
    '/core/admin/people',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'email', 'orgRole'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 120 },
            email: {
              type: 'string',
              minLength: 3,
              maxLength: 254,
              pattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$',
            },
            orgRole: { type: 'string', enum: ORG_ROLES },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await admin(request, reply)
      if (!principal) return
      const name = request.body.name.trim()
      const email = request.body.email.trim().toLowerCase()
      if (!name) return reply.code(400).send({ error: 'name_required' })
      const [taken] = await db.query('SELECT 1 FROM users WHERE lower(email) = $1', [email])
      if (taken) return reply.code(409).send({ error: 'email_in_use' })
      const id = randomUUID()
      await db.query('INSERT INTO users (id, name, org_role, email) VALUES ($1, $2, $3, $4)', [
        id,
        name,
        request.body.orgRole,
        email,
      ])
      await audit(db, principal, 'person.add', null, id, { orgRole: request.body.orgRole })
      // The person exists either way; a failed invitation can be sent again from the list.
      let invitation: string
      try {
        invitation = await invite(email)
      } catch (error) {
        request.log.error({ error }, 'invitation failed')
        invitation = 'failed'
      }
      return reply.code(201).send({ id, invitation })
    },
  )

  app.patch<{ Params: { id: string }; Body: { name?: string; orgRole?: OrgRole } }>(
    '/core/admin/people/:id',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 120 },
            orgRole: { type: 'string', enum: ORG_ROLES },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await admin(request, reply)
      if (!principal) return
      const [user] = await db.query<{ id: string; org_role: OrgRole }>(
        'SELECT id, org_role FROM users WHERE id = $1',
        [request.params.id],
      )
      if (!user) return reply.code(404).send({ error: 'not_found' })
      const { name, orgRole } = request.body
      // There must always be someone who can manage people.
      if (
        orgRole !== undefined &&
        orgRole !== 'org_admin' &&
        user.org_role === 'org_admin' &&
        (await adminCount()) <= 1
      ) {
        return reply.code(400).send({ error: 'last_admin' })
      }
      await db.query(
        'UPDATE users SET name = COALESCE($2, name), org_role = COALESCE($3, org_role) WHERE id = $1',
        [user.id, name?.trim() || null, orgRole ?? null],
      )
      await audit(db, principal, 'person.edit', null, user.id, request.body)
      return { id: user.id }
    },
  )

  app.post<{ Params: { id: string } }>('/core/admin/people/:id/invite', async (request, reply) => {
    const principal = await admin(request, reply)
    if (!principal) return
    const [user] = await db.query<{ email: string | null }>(
      'SELECT email FROM users WHERE id = $1',
      [request.params.id],
    )
    if (!user) return reply.code(404).send({ error: 'not_found' })
    if (!user.email) return reply.code(400).send({ error: 'no_email' })
    try {
      const invitation = await invite(user.email, { resend: true })
      await audit(db, principal, 'person.invite', null, request.params.id, { invitation })
      return { invitation }
    } catch (error) {
      request.log.error({ error }, 'invitation failed')
      return reply.code(502).send({ error: 'invite_failed' })
    }
  })

  app.post<{ Body: { key: string; name: string; isPrivate?: boolean } }>(
    '/core/admin/teams',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['key', 'name'],
          properties: {
            // The key starts every item key of the team (DATA-12), so it follows the same shape.
            key: { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9]{1,5}$' },
            name: { type: 'string', minLength: 1, maxLength: 60 },
            isPrivate: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = await admin(request, reply)
      if (!principal) return
      const key = request.body.key.toUpperCase()
      const name = request.body.name.trim()
      if (!name) return reply.code(400).send({ error: 'name_required' })
      const [taken] = await db.query('SELECT 1 FROM teams WHERE id = $1 OR key = $1', [key])
      if (taken) return reply.code(409).send({ error: 'team_exists' })
      // The default stages arrive with the team (database trigger).
      await db.query('INSERT INTO teams (id, key, name, is_private) VALUES ($1, $1, $2, $3)', [
        key,
        name,
        request.body.isPrivate === true,
      ])
      await audit(db, principal, 'team.add', key, key, { name })
      return reply.code(201).send({ id: key })
    },
  )

  app.put<{ Params: { teamId: string; userId: string }; Body: { role: TeamRole } }>(
    '/core/admin/teams/:teamId/members/:userId',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['role'],
          properties: { role: { type: 'string', enum: TEAM_ROLES } },
        },
      },
    },
    async (request, reply) => {
      const principal = await admin(request, reply)
      if (!principal) return
      const { teamId, userId } = request.params
      const [team] = await db.query('SELECT 1 FROM teams WHERE id = $1', [teamId])
      const [user] = await db.query('SELECT 1 FROM users WHERE id = $1', [userId])
      if (!team || !user) return reply.code(404).send({ error: 'not_found' })
      await db.query(
        `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)
         ON CONFLICT (team_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
        [teamId, userId, request.body.role],
      )
      await audit(db, principal, 'team.member.set', teamId, userId, { role: request.body.role })
      return { teamId, userId, role: request.body.role }
    },
  )

  app.delete<{ Params: { teamId: string; userId: string } }>(
    '/core/admin/teams/:teamId/members/:userId',
    async (request, reply) => {
      const principal = await admin(request, reply)
      if (!principal) return
      const { teamId, userId } = request.params
      await db.query('DELETE FROM team_members WHERE team_id = $1 AND user_id = $2', [
        teamId,
        userId,
      ])
      await audit(db, principal, 'team.member.remove', teamId, userId)
      return { removed: true }
    },
  )
}

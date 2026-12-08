import Fastify, { type FastifyInstance } from 'fastify'
import { WORK_ITEM_KINDS } from '@wm/shared'
import type { Db } from './db/db.js'
import { registerAuth, type IdTokenVerifier } from './auth.js'
import { registerItemRoutes } from './routes/items.js'
import { registerReviewRoutes } from './routes/reviews.js'
import { registerRecordRoutes } from './routes/records.js'
import { registerBoardRoutes } from './routes/board.js'
import { registerCodeRoutes } from './routes/code.js'
import { registerCommentRoutes } from './routes/comments.js'
import { registerDashboardRoutes } from './routes/dashboards.js'
import { registerPeopleRoutes } from './routes/people.js'
import { registerCoreRoutes } from './routes/core.js'
import { registerWorkRoutes } from './routes/work.js'
import { registerViewRoutes } from './routes/views.js'
import { registerLive } from './live.js'
import { registerExportRoutes } from './routes/export.js'
import { registerCommitRoutes } from './routes/commit.js'
import { registerBriefRoutes } from './routes/brief.js'
import { registerListRoutes } from './routes/list.js'
import { registerItemFieldRoutes } from './routes/item-fields.js'
import { registerActivityRoutes } from './routes/activity.js'
import { registerLinkRoutes } from './routes/links.js'
import { registerImportedRoutes } from './routes/imported.js'
import { registerMyDashboardRoutes } from './routes/my-dashboards.js'
import { registerBulkRoutes } from './routes/bulk.js'
import { memoryFileStore, type FileStore } from './files.js'
import { noInviter, type Inviter } from './invites.js'
import { registerAdminRoutes } from './routes/admin.js'

export interface AppOptions {
  /** Without a database only the health and meta routes exist. */
  db?: Db
  /** Development-only header sign-in. See principal.ts. Never enable in production. */
  devAuth?: boolean
  /** Shared secret for signed code host events. Without it the webhook is off. */
  codeWebhookSecret?: string
  /** Checks Cognito ID tokens (specs/sign-in.md). Without it, only development sign-in works. */
  verifyIdToken?: IdTokenVerifier
  /** Where attachment bytes go. Defaults to memory (tests). */
  files?: FileStore
  /** Sends sign-in invitations. Without it, adding a person sends nothing. */
  invite?: Inviter
  /** What the web app may read before anyone signs in: where to send people to sign in. */
  publicConfig?: PublicConfig
  /**
   * When set, every request except the health check must carry this value in `x-wm-origin`.
   * CloudFront adds it, so calls that go around CloudFront to the server are refused.
   */
  originSecret?: string
}

export interface PublicConfig {
  /** Cognito managed login; null means development sign-in. */
  auth: { domain: string; clientId: string } | null
}

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: process.env['NODE_ENV'] !== 'test',
    // Reject unknown fields instead of silently dropping them (Fastify's default).
    ajv: { customOptions: { removeAdditional: false } },
  })

  const originSecret = options.originSecret
  if (originSecret) {
    app.addHook('onRequest', async (request, reply) => {
      // The server checks its own health without going through CloudFront.
      if (request.url === '/health') return
      if (request.headers['x-wm-origin'] !== originSecret) {
        return reply.code(403).send({ error: 'forbidden' })
      }
    })
  }

  // The deploy's smoke test and the server's own check call this; it fails when the database
  // does not answer.
  app.get('/health', async (_request, reply) => {
    if (!options.db) return { status: 'ok' }
    try {
      await options.db.query('SELECT 1')
      return { status: 'ok' }
    } catch {
      return reply.code(503).send({ status: 'database_unavailable' })
    }
  })

  // The web app asks this first, so one build works in every environment. Nothing secret:
  // the sign-in address and the public client id are visible to anyone who opens the site.
  app.get('/config', async () => options.publicConfig ?? { auth: null })

  // Placeholder route so web and mobile clients have something real to call.
  app.get('/meta/work-item-kinds', async () => ({ kinds: WORK_ITEM_KINDS }))

  if (options.db) {
    if (options.verifyIdToken) registerAuth(app, options.db, options.verifyIdToken)
    registerItemRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerCoreRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerWorkRoutes(app, {
      db: options.db,
      devAuth: options.devAuth === true,
      files: options.files ?? memoryFileStore(),
    })
    registerViewRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerLive(app, { db: options.db, devAuth: options.devAuth === true })
    registerExportRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerCommitRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerBriefRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerListRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerItemFieldRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerActivityRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerLinkRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerImportedRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerMyDashboardRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerBulkRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerAdminRoutes(app, {
      db: options.db,
      devAuth: options.devAuth === true,
      invite: options.invite ?? noInviter,
    })
    registerReviewRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerRecordRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerBoardRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerCommentRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerDashboardRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerPeopleRoutes(app, { db: options.db, devAuth: options.devAuth === true })
    registerCodeRoutes(app, {
      db: options.db,
      devAuth: options.devAuth === true,
      webhookSecret: options.codeWebhookSecret,
    })
  }

  return app
}

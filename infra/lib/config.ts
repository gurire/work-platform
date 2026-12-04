/**
 * Dev and prod are two copies of the same app in ONE AWS account (ADR 0002).
 * Every resource carries an `env` tag and a `wm-<env>-` name prefix so IAM
 * policies, budgets and humans can tell them apart.
 */
export type EnvName = 'dev' | 'prod'

export interface EnvConfig {
  readonly name: EnvName
  /** Prefix for physical resource names, e.g. "wm-dev". */
  readonly prefix: string
  /**
   * Keep the data disk, uploaded files, accounts and 30 days of backups when a stack is deleted.
   * True for both: dev is the copy people actually work in until a separate prod exists.
   */
  readonly retainData: boolean
  /**
   * Extra addresses of the web app for sign-in redirects (specs/sign-in.md), each ending in
   * "/". The deployed site's own address is added by the hosting stack; list here only what it
   * cannot know: a local machine for dev, or a custom domain once one is bought.
   */
  readonly appUrls: readonly string[]
  /** Prefix for the Cognito sign-in domain; must be unique in the region. */
  readonly authDomainPrefix: string
  /** Who gets downtime alerts: the owner and a named deputy (WP-BRIEF-002). Set before go-live. */
  readonly alertEmails: readonly string[]
}

export const ENVIRONMENTS: Record<EnvName, EnvConfig> = {
  dev: {
    name: 'dev',
    prefix: 'wm-dev',
    retainData: true,
    appUrls: ['http://localhost:5173/'],
    authDomainPrefix: 'gurire-wm-dev',
    alertEmails: ['rithwik.gunnuthula@otsi.co.in'],
  },
  prod: {
    name: 'prod',
    prefix: 'wm-prod',
    retainData: true,
    appUrls: [],
    authDomainPrefix: 'gurire-wm-prod',
    // The owner for now; add a named deputy before go-live (open decision in the brief).
    alertEmails: ['rithwik.gunnuthula@otsi.co.in'],
  },
}

/** GitHub repository allowed to deploy through OIDC. */
export const GITHUB_REPO = 'gurire/work-platform'

/**
 * The repository as GitHub names it when it asks AWS for access. Repositories created after
 * 15 July 2026 are identified by name AND permanent number (owner@id/repo@id), so that a
 * deleted and re-registered name can never pass as this one. The numbers come from
 * `gh api repos/gurire/work-platform --jq '[.owner.id, .id]'` and never change.
 */
export const GITHUB_SUBJECT = 'repo:gurire@38124786/work-platform@1442563883'

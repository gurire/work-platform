# ADR 0009: One small server

- **Date:** 4 Dec 2026
- **Status:** Accepted (owner's decision, 4 Dec 2026)

## Context

The first hosting design used managed pieces throughout: a load balancer, a managed PostgreSQL
database and a container service. It costs about US$50–60 a month whether one person uses it or
fifty, because three of its parts bill by the hour. The platform is for a group of 20 to 30
people, and the owner wants the running cost as close to zero as is sensible.

## Decision

Run the API and PostgreSQL side by side on one small server (EC2 `t4g.micro`), with:

- the web app on S3 and CloudFront, as before;
- CloudFront calling the server directly for `/api/*`, with a header the API checks, so there
  is no load balancer;
- the database on its own encrypted disk that outlives the server;
- a nightly database dump to S3, kept 30 days in Prod;
- the server pulling its own updates: each deploy writes a release note, and the server reads
  it every minute. Nothing outside needs a way into the server;
- sign-in (Cognito), file storage (S3) and the deploy pipeline unchanged.

About US$10 a month.

## Consequences

- One machine is one point of failure: if it stops, the site is down until it is back.
- A deploy restarts the API: about a minute of downtime, accepted by the owner.
- Backups are nightly, so a restore can lose up to a day. The managed database offered
  restore to any second.
- The server needs occasional care (operating system updates, watching the disk), described in
  `docs/runbook.md`.
- Growing out of it is a known path: the managed design is in the repository's history, and the
  database moves with a dump and restore.

## Alternatives considered

- **Keep the managed design, trimmed** (no load balancer): about US$25–30 a month; the managed
  database alone is about US$15.
- **AWS Lightsail** (about US$7 a month): cheaper, but its servers cannot hold an AWS role, so
  the API would need long-lived access keys stored on the machine. Rejected for that reason.
- **Free tiers elsewhere** (a free virtual machine, or a free hosted database plus a free app
  host): no cost, but limits and terms that change, pausing when idle, and no backups.

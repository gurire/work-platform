# Runbook

What runs where, how it gets there, and what to do when something breaks. Written for the owner
and the named deputy. Every command here is run by a person with the `wm-admin` profile, never
from a Claude session.

## What runs where

The platform runs on one small server (`docs/adr/0009-one-small-server.md`).

| Piece    | Where                                                        | Name                                         |
| -------- | ------------------------------------------------------------ | -------------------------------------------- |
| Web app  | S3 bucket behind CloudFront                                  | stack `wm-<env>-hosting`, output `SiteUrl`   |
| API      | A container on the server (EC2 `t4g.micro`, 1 GB)            | container `wm-api`; server id in `ServerId`  |
| Database | PostgreSQL 16 in a container on the same server              | container `wm-db`, data on its own 8 GB disk |
| Backups  | Nightly database dump to S3, kept 30 days in Prod (7 in Dev) | output `BackupsBucket`, folder `daily/`      |
| Files    | S3 attachments bucket (Foundation stack)                     | env `WM_FILES_BUCKET`                        |
| Sign-in  | Cognito (Auth stack)                                         |                                              |
| Logs     | On the server, the last 30 MB per container                  | `docker logs wm-api`, `docker logs wm-db`    |
| Alerts   | SNS topic emailing `alertEmails` in `infra/lib/config.ts`    | alarm `ServerDown`                           |

`/api/*` on the site goes to the API (CloudFront strips the `/api`); everything else is the web
app. Live updates use a WebSocket at `/api/live`.

Rough running cost per stage: about US$10 a month (the server, its public address, and 20 GB of
disk), plus cents for storage. Check it in the AWS Pricing Calculator; it is an estimate, not a
quote.

### What this design trades away

- **One machine.** If the server stops, the site is down until it is back, usually minutes.
- **Updates restart the API**, so there is about a minute of downtime per deploy.
- **Backups are nightly**, not continuous: a restore can lose up to a day of work.

### Known limitation: HTTP between CloudFront and the server

CloudFront talks to the server over plain HTTP inside AWS's network. Browsers only ever see
HTTPS. The API refuses any request that does not carry the header CloudFront adds, so calling
the server's address directly gets a 403. Once a domain exists, put a certificate on the server
and switch the `/api/*` origin to `HTTPS_ONLY`.

## Getting a shell on the server

There is no SSH key and no SSH port. Use Session Manager:

```bash
aws ssm start-session --target <ServerId> --profile wm-admin
```

(or EC2 console → the instance → _Connect_ → _Session Manager_). Then `sudo -i`.

Useful once in:

```bash
docker ps                          # wm-api and wm-db should both be "Up"
docker logs --tail 100 wm-api      # the API's recent log
journalctl -u wm-release -n 50     # what the release job last did
journalctl -u wm-backup -n 20      # what the backup job last did
systemctl list-timers 'wm-*'       # when each job runs next
```

## Deploying

Deploys only happen through GitHub Actions (`.github/workflows/deploy.yml`):

- Every push to `main` deploys **Dev**.
- **Prod** deploys only from **Actions → Deploy → Run workflow → Prod**, through the
  `production` environment.

The workflow runs the tests, builds the web app, then `cdk deploy`. CDK builds the API image from
`apps/api/Dockerfile`, pushes it to its own bootstrap repository, and writes a **release note**
(the parameter `/wm-<env>/release`) naming that image and the API's settings. The server reads
the note every minute; when it changes, the server pulls the image and restarts the API. Nothing
outside the server needs a way into it. The workflow ends with a smoke test that calls
`<SiteUrl>api/health` until it answers.

Before the first Prod deploy, put the owner's and deputy's addresses in `alertEmails` in
`infra/lib/config.ts`. Each person must click the confirmation link AWS emails them, or they get
no alerts.

## Rolling back

1. In GitHub, revert the bad commit on `main` (or re-run an older successful Deploy run).
2. The next deploy writes the old image into the release note, and the server switches back
   within a minute.

Database changes are expand/contract only, so the previous API version still works with the
newer schema. Never write a migration that the previous version cannot run against.

## When an alert fires

**ServerDown**: the server is failing its status checks.

1. Open the site. If it works, the alarm is recovering; watch for the "OK" email.
2. EC2 console → the instance → _Status and alarms_. If the instance is stopped or impaired:
   _Instance state → Reboot_ (or _Stop_, then _Start_). The database and API start by themselves.
3. If the instance is running but the site shows an error, get a shell (above) and look at
   `docker ps` and `docker logs --tail 100 wm-api`.
   - `wm-api` missing or restarting: `systemctl start wm-release` runs the release job now;
     `journalctl -u wm-release -n 50` says why it failed.
   - `wm-db` not running: `docker start wm-db`, then `docker logs --tail 50 wm-db`.
4. Disk full (`df -h /data`): grow the data disk in the EC2 console (_Volumes → Modify_), then
   on the server `xfs_growfs /data`.

## Database

- It listens on the server only (`127.0.0.1`); nothing outside can connect to it.
- The password is made on the server at first start and kept on the data disk
  (`/data/db-password`). It is not in the repository, in GitHub, or in any AWS setting.
- To run a query: get a shell, then `docker exec -it wm-db psql -U workplatform workplatform`.
- The data disk is separate from the server's own disk, encrypted, and in Prod it is kept even
  if the stack is deleted.

## Backups

1. **Nightly dump**: at 02:00 India time the server writes a full dump to
   `s3://<BackupsBucket>/daily/<date>.dump`. Prod keeps 30 days.
2. **Export**: an org admin can download everything from `GET /api/core/export` (JSON, all
   tables) or `GET /api/core/export?format=csv` (work items, opens in Excel). Take one before any
   risky change and once a month as an offline copy.
3. **Disk snapshot** (optional, before a risky change): EC2 console → _Volumes_ → the data
   volume → _Create snapshot_. Costs cents; delete it afterwards.

Check that last night's backup exists:

```bash
aws s3 ls s3://<BackupsBucket>/daily/ --profile wm-admin
```

## Restore drill (do this once before go-live, then every quarter)

The point is to prove a backup can actually be read, without touching the live database. On the
server (shell as above, `sudo -i`):

```bash
. /opt/wm/settings
aws s3 cp "s3://$BACKUP_BUCKET/daily/<date>.dump" /tmp/drill.dump --region "$REGION"
docker exec wm-db createdb -U workplatform drill
docker exec -i wm-db pg_restore -U workplatform -d drill --no-owner < /tmp/drill.dump
docker exec wm-db psql -U workplatform -d drill -c \
  "select (select count(*) from work_items) items, (select count(*) from comments) comments, (select max(id) from schema_migrations) migration"
docker exec wm-db dropdb -U workplatform drill
rm /tmp/drill.dump
```

The counts should be close to the live site's, and the migration should be the latest one. Write
the date, the backup used, the counts and how long it took in the drill log below.

### Real restore

This replaces the live data with a backup. Everything entered since that backup is lost, so take
a fresh dump first (`/opt/wm/backup.sh` writes today's).

```bash
. /opt/wm/settings
aws s3 cp "s3://$BACKUP_BUCKET/daily/<date>.dump" /tmp/restore.dump --region "$REGION"
docker stop wm-api
docker exec wm-db dropdb -U workplatform workplatform
docker exec wm-db createdb -U workplatform workplatform
docker exec -i wm-db pg_restore -U workplatform -d workplatform --no-owner < /tmp/restore.dump
docker start wm-api
rm /tmp/restore.dump
```

## Replacing the server

Needed only to move to a newer machine image or to change the first-start script
(`infra/lib/server-setup.ts`); neither happens as a side effect of an ordinary deploy.

1. Take a fresh backup (`/opt/wm/backup.sh` on the server) and a snapshot of the data volume.
2. Change the id in `ServerImage` in `infra/lib/hosting-stack.ts` (`server-image-1` to
   `server-image-2`), merge, and let the deploy run.
3. The new server waits for the old one to let go of the data disk, attaches it, and starts.
   Expect about five minutes of downtime. Check the site and `docker ps` afterwards.

## Going back to the managed design

The earlier design (managed database, load balancer, container service; about US$50–60 a month)
is in the repository's history: `infra/lib/hosting-stack.ts` as of pull request #45. Moving back
means restoring that file, deploying, and loading the latest dump into the new database.

### Drill log

| Date | Backup used | Items / comments counted | Minutes taken | By  |
| ---- | ----------- | ------------------------ | ------------- | --- |

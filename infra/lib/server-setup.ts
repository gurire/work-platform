/**
 * What the server does on its first start (docs/adr/0009-one-small-server.md): installs Docker,
 * mounts the data disk, starts PostgreSQL, and installs two small jobs:
 *
 * - the release job, every minute: reads the release note the deploy writes (which API image
 *   to run and with which settings) and, when it has changed, pulls the image and restarts
 *   the API. The server pulls its own updates, so nothing outside needs a way in.
 * - the backup job, nightly: a full database dump to the backups bucket.
 *
 * This script runs once per server. Changing it does not change a running server; it takes
 * effect when the server is replaced (see the runbook).
 */
export interface ServerSetup {
  readonly region: string
  /** Name of the parameter holding the release note. */
  readonly releaseParameter: string
  readonly backupBucket: string
  /** The disk that holds the database, attached by the server itself. */
  readonly dataVolumeId: string
}

const SCRIPT = String.raw`#!/bin/bash
set -euxo pipefail

REGION='__REGION__'
RELEASE_PARAM='__RELEASE_PARAM__'
BACKUP_BUCKET='__BACKUP_BUCKET__'
DATA_VOLUME='__DATA_VOLUME__'

dnf install -y docker
systemctl enable --now docker

# 1 GB of memory is enough day to day; swap keeps a busy moment from stopping the database.
if [ ! -f /swapfile ]; then
  dd if=/dev/zero of=/swapfile bs=1M count=1024
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# The data disk outlives the server. When a server is replaced, the old one still holds the
# disk for a few minutes, so keep trying until it lets go.
TOKEN=$(curl -sS -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 300' http://169.254.169.254/latest/api/token)
INSTANCE=$(curl -sS -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/instance-id)
ROOT_DISK=$(lsblk -no PKNAME "$(findmnt -no SOURCE /)")
data_disk() { lsblk -dn -o NAME,TYPE | awk '$2 == "disk" { print $1 }' | grep -v "^$ROOT_DISK$" | head -n 1; }
for attempt in $(seq 1 120); do
  [ -n "$(data_disk)" ] && break
  aws ec2 attach-volume --region "$REGION" --volume-id "$DATA_VOLUME" --instance-id "$INSTANCE" --device /dev/sdf || true
  sleep 10
done
DISK="/dev/$(data_disk)"
[ -b "$DISK" ]
# A brand-new disk has no filesystem; an existing one is never formatted again.
if ! blkid "$DISK" >/dev/null 2>&1; then mkfs -t xfs "$DISK"; fi
mkdir -p /data
echo "UUID=$(blkid -s UUID -o value "$DISK") /data xfs defaults,nofail 0 2" >> /etc/fstab
mount /data
mkdir -p /data/postgres /opt/wm

# The database password is made here, kept on the data disk, and never leaves the server.
# Stop echoing commands while it is in hand, so it never reaches the start-up log.
set +x
if [ ! -f /data/db-password ]; then (umask 077; openssl rand -hex 24 > /data/db-password); fi
DB_PASSWORD=$(cat /data/db-password)

cat > /opt/wm/settings <<SETTINGS
REGION=$REGION
RELEASE_PARAM=$RELEASE_PARAM
BACKUP_BUCKET=$BACKUP_BUCKET
SETTINGS
(umask 077; cat > /opt/wm/db.env <<DBENV
DATABASE_URL=postgres://workplatform:$DB_PASSWORD@127.0.0.1:5432/workplatform
DATABASE_SSL=off
DBENV
)

# PostgreSQL listens on this machine only.
docker run -d --name wm-db --restart unless-stopped \
  -p 127.0.0.1:5432:5432 --shm-size=128m \
  -e POSTGRES_USER=workplatform -e POSTGRES_PASSWORD="$DB_PASSWORD" -e POSTGRES_DB=workplatform \
  -v /data/postgres:/var/lib/postgresql/data \
  --log-opt max-size=10m --log-opt max-file=3 \
  public.ecr.aws/docker/library/postgres:16-alpine
set -x

cat > /opt/wm/release.sh <<'RELEASE'
#!/bin/bash
# Runs every minute: start the API version the last deploy asked for, if it is not running.
set -euo pipefail
exec 9>/run/wm-release.lock
flock -n 9 || exit 0
. /opt/wm/settings
want=$(aws ssm get-parameter --region "$REGION" --name "$RELEASE_PARAM" --query Parameter.Value --output text)
have=$(cat /opt/wm/current.json 2>/dev/null || true)
running=$(docker inspect -f '{{.State.Running}}' wm-api 2>/dev/null || echo false)
if [ "$want" = "$have" ] && [ "$running" = "true" ]; then exit 0; fi
image=$(printf '%s' "$want" | python3 -c 'import json, sys; print(json.load(sys.stdin)["image"])')
(umask 077
 printf '%s' "$want" | python3 -c 'import json, sys
for key, value in json.load(sys.stdin)["env"].items():
    print(f"{key}={value}")' > /opt/wm/api.env
 cat /opt/wm/db.env >> /opt/wm/api.env)
registry=$(printf '%s' "$image" | cut -d/ -f1)
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$registry"
docker pull "$image"
docker rm -f wm-api >/dev/null 2>&1 || true
# Host networking: the API reaches PostgreSQL on 127.0.0.1 and AWS with the server's own role.
docker run -d --name wm-api --restart unless-stopped --network host \
  --env-file /opt/wm/api.env --log-opt max-size=10m --log-opt max-file=3 "$image"
printf '%s' "$want" > /opt/wm/current.json
docker image prune -af >/dev/null 2>&1 || true
RELEASE

cat > /opt/wm/backup.sh <<'BACKUP'
#!/bin/bash
# Runs nightly: a full database dump to the backups bucket (docs/runbook.md, Backups).
set -euo pipefail
. /opt/wm/settings
docker exec wm-db pg_dump -U workplatform -Fc workplatform \
  | aws s3 cp - "s3://$BACKUP_BUCKET/daily/$(date -u +%F).dump" --region "$REGION"
BACKUP
chmod 700 /opt/wm/release.sh /opt/wm/backup.sh

cat > /etc/systemd/system/wm-release.service <<'UNIT'
[Unit]
Description=Work Platform: run the released API version
After=docker.service
[Service]
Type=oneshot
ExecStart=/opt/wm/release.sh
UNIT
cat > /etc/systemd/system/wm-release.timer <<'UNIT'
[Unit]
Description=Work Platform: check for a new release every minute
[Timer]
OnBootSec=30
OnUnitActiveSec=60
[Install]
WantedBy=timers.target
UNIT
cat > /etc/systemd/system/wm-backup.service <<'UNIT'
[Unit]
Description=Work Platform: nightly database backup
After=docker.service
[Service]
Type=oneshot
ExecStart=/opt/wm/backup.sh
UNIT
cat > /etc/systemd/system/wm-backup.timer <<'UNIT'
[Unit]
Description=Work Platform: back up the database at 02:00 India time
[Timer]
OnCalendar=*-*-* 20:30:00 UTC
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now wm-release.timer wm-backup.timer
`

/** The first-start script with this environment's names filled in. */
export function serverSetupScript(setup: ServerSetup): string {
  return SCRIPT.replace('__REGION__', setup.region)
    .replace('__RELEASE_PARAM__', setup.releaseParameter)
    .replace('__BACKUP_BUCKET__', setup.backupBucket)
    .replace('__DATA_VOLUME__', setup.dataVolumeId)
}

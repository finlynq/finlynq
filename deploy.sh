#!/usr/bin/env bash
set -euo pipefail

# PF Deploy Script
# Pulls latest code, builds, and restarts the service.
# Usage: ./deploy.sh [--skip-pull] [--skip-build]
#
# Auto-detects target env from where the script lives:
#   /home/projects/pf     -> service "pf"     (production)
#   /home/projects/pf-dev -> service "pf-dev"
# Override either with APP_DIR=... SERVICE_NAME=... env vars before invoking.
# (Staging environment was deprecated 2026-05-03.)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-$SCRIPT_DIR}"
case "$APP_DIR" in
  *pf-dev) SERVICE_NAME="${SERVICE_NAME:-pf-dev}" ;;
  *)       SERVICE_NAME="${SERVICE_NAME:-pf}" ;;
esac

SKIP_PULL=false
SKIP_BUILD=false

for arg in "$@"; do
  case $arg in
    --skip-pull)  SKIP_PULL=true ;;
    --skip-build) SKIP_BUILD=true ;;
    *) echo "Unknown option: $arg"; exit 1 ;;
  esac
done

cd "$APP_DIR"

echo "==> PF Deploy started at $(date)"

# Determine repo owner to run git/npm as the correct user
REPO_OWNER=$(stat -c '%U' "$APP_DIR/.git" 2>/dev/null || echo "")
run_as() {
  if [ -n "$REPO_OWNER" ] && [ "$REPO_OWNER" != "$(whoami)" ]; then
    sudo -u "$REPO_OWNER" bash -c "cd $APP_DIR && $*"
  else
    bash -c "cd $APP_DIR && $*"
  fi
}

# 1. Pull latest code
# Hardened: a previous ad-hoc edit on the server left the working tree dirty,
# which caused `git pull --ff-only` to abort and the deploy to silently stop
# before restarting the service. We now stash any stray local changes (keeping
# a timestamped backup as a safety net) and fast-forward by resetting to
# origin's tip, so no future dirty-tree state can block a deploy.
OLD_HASH="$(sha256sum "$0" 2>/dev/null | cut -d' ' -f1 || echo "")"
if [ "$SKIP_PULL" = false ]; then
  echo "==> Fetching latest code..."
  run_as "git fetch --prune origin"

  STASH_TAG="pre-deploy-$(date +%Y%m%d_%H%M%S)"
  if ! run_as "git diff --quiet HEAD" || ! run_as "git diff --quiet --cached HEAD"; then
    echo "==> Working tree is dirty — stashing local changes as '$STASH_TAG' before resetting"
    run_as "git stash push --include-untracked -m '$STASH_TAG'" || true
  fi

  BRANCH="$(run_as 'git rev-parse --abbrev-ref HEAD')"
  echo "==> Resetting $BRANCH to origin/$BRANCH"
  run_as "git reset --hard origin/$BRANCH"

  # Bash reads scripts incrementally by byte offset. If git just rewrote
  # this file, the rest of the deploy would read garbage from a different
  # byte position in the new file. Re-exec ourselves so the rest of the
  # deploy uses the freshly-pulled script. Pass --skip-pull to avoid loops;
  # the PF_DEPLOY_REEXECED guard is a belt-and-suspenders second loop check.
  if [ -z "${PF_DEPLOY_REEXECED:-}" ]; then
    NEW_HASH="$(sha256sum "$0" 2>/dev/null | cut -d' ' -f1 || echo "")"
    if [ -n "$OLD_HASH" ] && [ -n "$NEW_HASH" ] && [ "$OLD_HASH" != "$NEW_HASH" ]; then
      echo "==> deploy.sh changed on disk — re-executing with the new version"
      export PF_DEPLOY_REEXECED=1
      EXTRA_ARGS=()
      [ "$SKIP_BUILD" = true ] && EXTRA_ARGS+=("--skip-build")
      exec "$0" --skip-pull "${EXTRA_ARGS[@]}"
    fi
  fi
else
  echo "==> Skipping git pull"
fi

# 2. Install dependencies
echo "==> Installing dependencies..."
run_as "npm install --prefer-offline"

# 2.5. Resolve DATABASE_URL once for backup + migrations.
#
# History (issue #5): a previous `npm run db:push` step here silently no-op'd
# because DATABASE_URL set on the systemd unit didn't survive the `sudo -u`
# hop in `run_as`. We side-step that by reading DATABASE_URL straight out
# of the systemd unit's EnvironmentFile and invoking psql/pg_dump from the
# deploy user (no sudo hop).
get_database_url() {
  if [ -n "${DATABASE_URL:-}" ]; then echo "$DATABASE_URL"; return 0; fi
  if [ -n "${PF_DATABASE_URL:-}" ]; then echo "$PF_DATABASE_URL"; return 0; fi
  local files
  files=$(sudo systemctl show "$SERVICE_NAME" -p EnvironmentFiles --value 2>/dev/null || true)
  if [ -n "$files" ]; then
    while IFS= read -r line; do
      [ -z "$line" ] && continue
      local path="${line%% *}"
      if [ -r "$path" ]; then
        local url
        url=$(grep -E '^(PF_)?DATABASE_URL=' "$path" 2>/dev/null | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//')
        if [ -n "$url" ]; then echo "$url"; return 0; fi
      fi
    done <<< "$files"
  fi
  local inline
  inline=$(sudo systemctl show "$SERVICE_NAME" -p Environment --value 2>/dev/null | tr ' ' '\n' | grep -E '^(PF_)?DATABASE_URL=' | tail -1 | cut -d= -f2- || true)
  if [ -n "$inline" ]; then echo "$inline"; return 0; fi
  return 1
}

DB_URL=$(get_database_url || true)
if [ -z "$DB_URL" ]; then
  echo "==> ERROR: could not determine DATABASE_URL for $SERVICE_NAME."
  echo "    Set DATABASE_URL in the deploy shell, or ensure the systemd unit's"
  echo "    EnvironmentFile (e.g. /etc/finlynq/finlynq.env) defines it."
  exit 1
fi

# 2.6. Backup database before any schema mutation.
#
# The backup directory is owner-only (0700) — pg_dump output contains every
# encrypted column's ciphertext plus the plaintext columns we have not
# migrated to encryption yet. Lock down permissions so a different local
# user on the box cannot read backups even if they slipped past directory
# ACLs.
#
# Encryption-at-rest (Open #5 in SECURITY_HANDOVER_2026-05-07.md): if a
# passphrase file is configured at $BACKUP_ENCRYPTION_KEY_FILE (default
# /etc/finlynq/backup-key), pipe pg_dump through gpg --symmetric AES-256
# and write a `.sql.gpg` instead. Operators decrypt during recovery via
# `scripts/restore-backup.sh`. If the passphrase file is absent, fall back
# to plaintext + warn — don't gate deploys on a key being present, since
# self-hosters who skip this step are still served by the 0700 dir + the
# new chmod 0400 on the encrypted file.
#
# Threat model addressed:
#  - A read-only break-in (e.g. log-aggregator-as-a-different-user reading
#    /opt/finlynq-backups due to a perms drift) cannot decrypt without the
#    passphrase file at /etc/finlynq/backup-key.
#  - The passphrase file itself is 0400 owned by root; only the deploy.sh
#    invocation (which already runs as root) can read it.
#
# Threat model NOT addressed:
#  - Full root compromise on the deploy host trivially reads both the key
#    and the backups. That's "ransomware paradise" no matter what we do
#    short of moving the key off-box (KMS, HSM); see follow-up.
echo "==> Backing up database..."
mkdir -p /opt/finlynq-backups
chmod 0700 /opt/finlynq-backups
BACKUP_TS=$(date +%Y%m%d_%H%M%S)
BACKUP_BASE="/opt/finlynq-backups/${SERVICE_NAME}_${BACKUP_TS}"
BACKUP_ENCRYPTION_KEY_FILE="${BACKUP_ENCRYPTION_KEY_FILE:-/etc/finlynq/backup-key}"

if [ -r "$BACKUP_ENCRYPTION_KEY_FILE" ] && command -v gpg >/dev/null 2>&1; then
  echo "==> Encrypting backup with key from $BACKUP_ENCRYPTION_KEY_FILE"
  pg_dump "$DB_URL" | \
    gpg --batch --symmetric --cipher-algo AES256 \
        --passphrase-file "$BACKUP_ENCRYPTION_KEY_FILE" \
        --no-tty --quiet \
        --output "${BACKUP_BASE}.sql.gpg"
  chmod 0400 "${BACKUP_BASE}.sql.gpg"
  echo "==> Backup complete (encrypted): ${BACKUP_BASE}.sql.gpg"
else
  if [ ! -r "$BACKUP_ENCRYPTION_KEY_FILE" ]; then
    echo "==> WARNING: backup-key file not readable at $BACKUP_ENCRYPTION_KEY_FILE — writing plaintext backup."
    echo "    To enable encryption-at-rest, follow the recovery playbook in scripts/restore-backup.sh"
  elif ! command -v gpg >/dev/null 2>&1; then
    echo "==> WARNING: gpg not on PATH — writing plaintext backup."
    echo "    Install gpg (apt-get install gnupg) to enable backup encryption."
  fi
  pg_dump "$DB_URL" > "${BACKUP_BASE}.sql"
  chmod 0400 "${BACKUP_BASE}.sql"
  echo "==> Backup complete (plaintext): ${BACKUP_BASE}.sql"
fi

# Retention. Default 7 days (owner decision 2026-12-01; was 14 and the
# directory had grown to 4 GB); override via BACKUP_RETENTION_DAYS in the
# deploy environment. Matches encrypted (.sql.gpg), legacy plaintext (.sql),
# gzipped legacy (.sql.gz), and the older .sql.enc filename.
#
# Without the nightly job (deploy/install-backup.sh) backups are only written by
# a deploy, so after a quiet week every backup is older than the window. The newest BACKUP_KEEP_MIN per service (pf, pf-dev,
# ...) are therefore never pruned, whatever their age.
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-7}"
BACKUP_KEEP_MIN="${BACKUP_KEEP_MIN:-3}"
if [[ "$BACKUP_RETENTION_DAYS" =~ ^[0-9]+$ ]] && [ "$BACKUP_RETENTION_DAYS" -gt 0 ] \
   && [[ "$BACKUP_KEEP_MIN" =~ ^[0-9]+$ ]]; then
  echo "==> Pruning backups older than ${BACKUP_RETENTION_DAYS} day(s), keeping the newest ${BACKUP_KEEP_MIN} per service..."
  for backup_prefix in $(ls -1 /opt/finlynq-backups 2>/dev/null \
      | sed -nE 's/^(.+)_[0-9]{8}_[0-9]{6}\.sql(\.gz|\.enc|\.gpg)?$/\1/p' | sort -u); do
    ls -1t /opt/finlynq-backups/"${backup_prefix}"_*.sql* 2>/dev/null \
      | tail -n +"$((BACKUP_KEEP_MIN + 1))" \
      | while read -r old_backup; do
          if [ -n "$(find "$old_backup" -maxdepth 0 -mtime +"$BACKUP_RETENTION_DAYS" 2>/dev/null)" ]; then
            rm -f "$old_backup" || true
          fi
        done || true
  done
fi

# 2.7. Schema migrations — automated, tracked, idempotent.
#
# Every file in scripts/migrations/*.sql is run exactly once per env.
# Bookkeeping lives in `schema_migrations(version PK, applied_at)`. Each
# migration is applied inside a single transaction together with the
# bookkeeping INSERT, so a partial failure rolls everything back and the
# next deploy retries cleanly. Run order is backup → migrations → build
# → restart, so a failed migration leaves the OLD service still running
# on the OLD schema with a known-good DB snapshot taken seconds earlier.
#
# Migration files MUST NOT contain their own BEGIN/COMMIT — the runner
# wraps the file body + the bookkeeping INSERT in a single transaction
# via `psql --single-transaction`, and an inner COMMIT would close the
# outer txn early and decouple the INSERT from the schema change.
echo "==> Running schema migrations..."
if ! command -v psql >/dev/null 2>&1; then
  echo "==> ERROR: psql not on PATH; install postgresql-client and re-run."
  exit 1
fi
MIGRATIONS_DIR="$APP_DIR/scripts/migrations"
BASELINE_FILE="$APP_DIR/scripts/baseline/0001_schema_baseline.sql"
psql "$DB_URL" -v ON_ERROR_STOP=1 -q -c "CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW());"

# Baseline step (GH #312). Replaying scripts/migrations/ against an EMPTY database
# does not work — measured 2026-07-24: 38 of 70 files fail and only 43 of 70
# tables get created, because much of the schema was historically created by
# untracked `scripts/migrate-*.sql` run by hand. So on an empty database we apply
# the full schema baseline first; it records the migrations it subsumes, and the
# loop below then skips them.
#
# INERT ON PROD AND DEV BY CONSTRUCTION: the guard fires only when `public` holds
# no ordinary tables besides `schema_migrations`, which can never be true of an
# environment that has ever served a request. Mirrors scripts/run-migrations.mjs.
EXISTING_TABLES=$(psql "$DB_URL" -tA -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'schema_migrations';")
if [ "$EXISTING_TABLES" = "0" ]; then
  if [ ! -f "$BASELINE_FILE" ]; then
    echo "==> ERROR: empty database but no baseline at $BASELINE_FILE."
    echo "==>        The migration chain alone cannot build the schema from zero."
    exit 1
  fi
  echo "==> Empty database detected — applying schema baseline..."
  psql "$DB_URL" -v ON_ERROR_STOP=1 --single-transaction -q -f "$BASELINE_FILE"
  echo "==> Baseline applied ($(psql "$DB_URL" -tA -c "SELECT count(*) FROM schema_migrations;") migration(s) recorded as subsumed)."
fi

APPLIED_COUNT=0
if [ -d "$MIGRATIONS_DIR" ]; then
  shopt -s nullglob
  for file in "$MIGRATIONS_DIR"/*.sql; do
    version="$(basename "$file" .sql)"
    # Filename gate: only [A-Za-z0-9_-]. This is the sole barrier against
    # SQL injection from a hostile migration filename — the SQL below
    # interpolates $version directly because psql's `:'ver'` parameter
    # substitution is a psql-script-only feature and is NOT processed by
    # the server when passed via -c. The regex permits no quote, semicolon,
    # backslash, or whitespace, so direct interpolation is safe.
    if ! [[ "$version" =~ ^[A-Za-z0-9_-]+$ ]]; then
      echo "==> ERROR: migration filename '$version' contains unsafe characters; rename to [A-Za-z0-9_-] only."
      exit 1
    fi
    exists=$(psql "$DB_URL" -tA -c "SELECT 1 FROM schema_migrations WHERE version = '$version';")
    if [ "$exists" = "1" ]; then continue; fi
    echo "==> Applying migration: $version"
    psql "$DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
      -f "$file" \
      -c "INSERT INTO schema_migrations (version) VALUES ('$version');"
    APPLIED_COUNT=$((APPLIED_COUNT + 1))
  done
  shopt -u nullglob
fi
if [ "$APPLIED_COUNT" -eq 0 ]; then
  echo "==> No new migrations to apply."
else
  echo "==> Applied $APPLIED_COUNT migration(s)."
fi

# 3. Build into a side directory. The live build in .next is NOT touched here.
#
# History (2026-11-10): this step used to move .next aside and delete it, THEN
# run `npm run build` in place. The service runs from .next/standalone
# (systemd WorkingDirectory) and reads every /_next/static/* file from disk per
# request, so for the whole build the live site served pages with no CSS/JS —
# and when the build FAILED (twice on prod that day: next/font/google could not
# download a font) it stayed that way, assets 500ing, until a later build
# succeeded, while /api/healthz and / kept answering 200.
#
# Now `next build` writes to $BUILD_DIR (next.config.ts reads NEXT_DIST_DIR) and
# .next is replaced only after the build AND the static copy have succeeded.
# Anything failing before the swap exits with the previous build still serving.
#
# Layout consequence: Next bakes the dist-dir NAME into the standalone bundle
# (server.js embeds distDir "./.next-deploy"), and renaming the outer directory
# does not change it. So after the swap the live tree is
#   .next/standalone/server.js
#   .next/standalone/.next-deploy/{server,static,cache}
# i.e. the inner directory keeps the build-time name. That is expected; the
# outer name stays .next because the systemd units point at .next/standalone.
# tsconfig.json lists .next-deploy/types so `next build` doesn't rewrite it.
BUILD_DIR=".next-deploy"
BUILD_INNER="$BUILD_DIR/standalone/$BUILD_DIR"
OLD_NEXT=""
if [ "$SKIP_BUILD" = false ]; then
  # Defensive chown opener (pitfall-#1 in memory/finlynq-deploy-pitfalls.md): a
  # deploy that died mid-flight once left 132 root-owned files that the service
  # user could not rm. Reclaim ownership of every tree we may remove below so a
  # half-failed deploy recovers on the next run without a manual chown.
  if [ -n "$REPO_OWNER" ]; then
    for d in .next "$BUILD_DIR" .next.old.*; do
      if [ -e "$d" ]; then sudo chown -R "$REPO_OWNER:$REPO_OWNER" "$d" 2>/dev/null || true; fi
    done
  fi
  # Leftovers from earlier deploys: a build dir from a failed or aborted build,
  # and old trees detached by a swap whose cleanup never ran (SSH dropout, or a
  # failed smoke check, which keeps the previous build for a manual rollback).
  # None of these is the live tree, so nothing is writing into them.
  echo "==> Clearing leftovers from earlier deploys..."
  run_as "rm -rf $BUILD_DIR .next.old.*"
  # The live tree's generated route types (.next/types, .next/dev/types) are
  # listed in tsconfig.json, so the build below would type-check the PREVIOUS
  # build's route list: deleting an API route then failed every box build with
  # "Cannot find module '.../route.js'" (2026-11-27, /api/onboarding/sample-data).
  # They are build-time only; the running server never reads them.
  run_as "rm -rf .next/types .next/dev/types"

  # One retry. The runner's "Typecheck & Build" job has already built this
  # commit before the deploy job starts, so a failure here is almost always the
  # box's environment (a font download, memory), and both 2026-11-10 failures
  # passed on a re-run minutes later. The first failure's output stays in the log.
  echo "==> Building Next.js into $BUILD_DIR (the live build in .next keeps serving)..."
  if ! run_as "NEXT_DIST_DIR=$BUILD_DIR npm run build"; then
    echo "==> Build failed. Retrying once in 30s; the live build is untouched."
    sleep 30
    run_as "rm -rf $BUILD_DIR"
    if ! run_as "NEXT_DIST_DIR=$BUILD_DIR npm run build"; then
      run_as "rm -rf $BUILD_DIR" || true
      echo "==> ERROR: the build failed twice. Nothing was swapped or restarted:"
      echo "    the previous build in .next is still serving."
      exit 1
    fi
  fi

  # Refuse to swap in anything that isn't the standalone layout described above
  # (e.g. a future Next that names the inner directory differently). Exiting
  # here leaves the live build serving, same as a failed build.
  if [ ! -f "$BUILD_DIR/standalone/server.js" ] || [ ! -d "$BUILD_INNER/server" ] || [ ! -d "$BUILD_DIR/static" ]; then
    echo "==> ERROR: $BUILD_DIR is not the expected standalone layout"
    echo "    (need $BUILD_DIR/standalone/server.js, $BUILD_INNER/server and $BUILD_DIR/static)."
    echo "    Nothing was swapped or restarted: the previous build in .next is still serving."
    exit 1
  fi

  # 4. Copy static assets + public into the NEW standalone bundle.
  # Next.js `output: "standalone"` produces standalone/server.js but
  # deliberately omits static/ and public/ — they must be copied in or the
  # server 404s every chunk/font/favicon. DEPLOY.md has documented this since
  # day one; the step was previously missing here, which made every deploy ship
  # a broken /_next/static/* tree until someone manually rsync'd it on the box.
  echo "==> Copying $BUILD_DIR/static + public/ into the new standalone bundle..."
  run_as "rm -rf $BUILD_INNER/static $BUILD_DIR/standalone/public"
  run_as "cp -r $BUILD_DIR/static $BUILD_INNER/static"
  run_as "cp -r public $BUILD_DIR/standalone/public"
else
  echo "==> Skipping build"
fi

# 5. Stamp a fresh DEPLOY_GENERATION so the new process issues JWTs with a new
# `gen` claim. Existing JWTs become invalid on verify and the client gets a
# 401 with `{ code: "deploy-reauth-required" }` so the UI can show a tailored
# re-login prompt. Written as a drop-in so systemd picks it up on restart
# without editing the unit file on every deploy. Done BEFORE the swap so the
# swap-to-restart gap below is as short as possible.
DEPLOY_GEN="$(date +%s)"
echo "==> Stamping DEPLOY_GENERATION=$DEPLOY_GEN"
sudo mkdir -p "/etc/systemd/system/${SERVICE_NAME}.service.d"
echo -e "[Service]\nEnvironment=DEPLOY_GENERATION=${DEPLOY_GEN}" | \
  sudo tee "/etc/systemd/system/${SERVICE_NAME}.service.d/deploy-generation.conf" > /dev/null
sudo systemctl daemon-reload

# 6. Swap the new build into .next, then restart straight away.
# Two renames, no copying or deleting: the old tree is only detached here
# (renamed to .next.old.<pid>) and is removed after the smoke check passes. The
# old process keeps serving until the restart; for the few seconds in between
# its absolute paths resolve into the new tree, the same short blip a restart
# always was. Never `rm -rf .next` in place: the running service writes
# fetch-cache files into its tree, and an in-place rm once raced those writes,
# failed with "Directory not empty" and left a half-deleted build.
if [ "$SKIP_BUILD" = false ]; then
  echo "==> Swapping the new build into .next..."
  if [ -d .next ]; then
    OLD_NEXT=".next.old.$$"
    run_as "mv .next $OLD_NEXT"
  fi
  run_as "mv $BUILD_DIR .next"
fi

# Fix ownership so the service user can read all build artifacts.
# Owner is derived from the checkout (REPO_OWNER, set above) so a future
# rename of the service account needs no edit here.
if [ -n "$REPO_OWNER" ]; then
  chown -R "$REPO_OWNER:$REPO_OWNER" .next || true
fi

# How to put the previous build back if the new one doesn't come up. Printed on
# a failed start or smoke check; the previous build is kept for exactly that.
print_rollback_hint() {
  if [ -n "$OLD_NEXT" ] && [ -d "$APP_DIR/$OLD_NEXT" ]; then
    echo ""
    echo "==> The previous build is kept at $APP_DIR/$OLD_NEXT. To put it back"
    echo "    (the next deploy deletes .next.old.* trees):"
    echo "      cd $APP_DIR && sudo -u ${REPO_OWNER:-\$USER} mv .next .next.old.failed \\"
    echo "        && sudo -u ${REPO_OWNER:-\$USER} mv $OLD_NEXT .next && sudo systemctl restart $SERVICE_NAME"
  fi
}

echo "==> Restarting $SERVICE_NAME service..."
sudo systemctl restart "$SERVICE_NAME"

# 7. Wait and verify service started
sleep 3
if ! systemctl is-active --quiet "$SERVICE_NAME"; then
  echo "==> ERROR: $SERVICE_NAME failed to start!"
  sudo systemctl status "$SERVICE_NAME" --no-pager
  print_rollback_hint
  exit 1
fi
echo "==> $SERVICE_NAME is running"

# 8. Smoke check — BLOCKING. Confirms the app is genuinely serving requests.
#
# This used to be a single `curl ... || echo "app may still be warming up"`,
# which could not fail: the warn branch swallowed the error and the deploy
# printed "completed successfully" over a dead app. It only checked healthz,
# so it also could not have caught a deploy that answered API routes while
# 500-ing on every page. Now delegated to scripts/smoke-check.sh (shared with
# the "Verify deployment" step in deploy-{prod,dev}.yml) and allowed to fail
# the deploy, which is what surfaces the breakage — on prod that non-zero exit
# is what opens the "🚨 Production deploy failed" issue.
echo "==> Running smoke check..."
APP_PORT=$(sudo systemctl show "$SERVICE_NAME" -p Environment --value 2>/dev/null | tr ' ' '\n' | grep '^PORT=' | cut -d= -f2 || echo "3000")

# set -e is already on, so a non-zero exit here aborts the deploy script. Print
# the tail of the service journal first — by the time anyone reads the CI log
# the interesting startup errors are the ones from the last few seconds.
if ! bash "$APP_DIR/scripts/smoke-check.sh" "http://localhost:${APP_PORT}" 90; then
  echo ""
  echo "==> Last 50 log lines from $SERVICE_NAME:"
  sudo journalctl -u "$SERVICE_NAME" -n 50 --no-pager || true
  print_rollback_hint
  exit 1
fi

# The new build is serving; the detached previous one can go.
if [ -n "$OLD_NEXT" ]; then
  echo "==> Removing the previous build ($OLD_NEXT)..."
  run_as "rm -rf $OLD_NEXT" || true
fi

echo "==> Deploy completed successfully at $(date)"

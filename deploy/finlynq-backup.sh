#!/usr/bin/env bash
#
# Nightly encrypted database backup for one Finlynq systemd service. Run by
# finlynq-backup@<service>.timer; see deploy/install-backup.sh.
#
# Usage: finlynq-backup.sh <service>      e.g. finlynq-backup.sh pf-dev
#
# Why: deploy.sh dumps the database before every deploy, and nothing else did.
# In a week without a deploy the newest backup was a week old.
#
# Same folder, file name, key and retention as deploy.sh, so
# scripts/restore-backup.sh reads both. Three differences, because nobody is
# watching this one run: it never writes an unencrypted dump, it checks the
# file by decrypting it to the end, and a failed run leaves no file behind that
# could pass for a backup.

set -euo pipefail
umask 077

SERVICE="${1:-}"
if ! [[ "$SERVICE" =~ ^[A-Za-z0-9_-]+$ ]]; then
  echo "ERROR: usage: finlynq-backup.sh <service>" >&2
  exit 2
fi

BACKUP_DIR="${BACKUP_DIR:-/opt/finlynq-backups}"
KEY_FILE="${BACKUP_ENCRYPTION_KEY_FILE:-/etc/finlynq/backup-key}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-7}"
KEEP_MIN="${BACKUP_KEEP_MIN:-3}"
# The backups share a disk with PostgreSQL, which stops when the disk is full.
MIN_FREE_MB="${BACKUP_MIN_FREE_MB:-3072}"

fail() { echo "ERROR: $SERVICE backup failed: $*" >&2; exit 1; }

for n in "$RETENTION_DAYS" "$KEEP_MIN" "$MIN_FREE_MB"; do
  [[ "$n" =~ ^[0-9]+$ ]] || fail "'$n' is not a whole number"
done
[ -s "$KEY_FILE" ] || fail "no backup key at $KEY_FILE; refusing to write an unencrypted dump"
[ -d "$BACKUP_DIR" ] || fail "$BACKUP_DIR does not exist"

FREE_MB="$(df -Pm "$BACKUP_DIR" | awk 'NR==2 {print $4}')"
[ "$FREE_MB" -ge "$MIN_FREE_MB" ] || fail "only ${FREE_MB} MB free, need ${MIN_FREE_MB} MB"

# The app's own database URL: its env files first, then the unit itself.
# PF_DATABASE_URL wins, as it does in the app.
unit_env() {
  local file
  systemctl show "$SERVICE" -p EnvironmentFiles --value | while IFS= read -r file; do
    file="${file%% (*}"
    [ -r "$file" ] && cat "$file" && echo
  done || true
  systemctl show "$SERVICE" -p Environment --value | tr ' ' '\n'
}
ENV_LINES="$(unit_env | tr -d '\r')"
DB_URL=""
for name in PF_DATABASE_URL DATABASE_URL; do
  DB_URL="$(sed -n "s/^$name=//p" <<< "$ENV_LINES" | head -1 | sed -e "s/^[\"']//" -e "s/[\"']\$//")"
  [ -z "$DB_URL" ] || break
done
[ -n "$DB_URL" ] || fail "no database URL in the $SERVICE unit"

WORK="$(mktemp -d)"
# Hidden, and no ".sql" in the name: neither prune nor restore can pick it up.
PARTIAL="$BACKUP_DIR/.$SERVICE.partial"
trap 'rm -rf "$WORK" "$PARTIAL"' EXIT
export GNUPGHOME="$WORK"

run_gpg() {
  gpg --batch --no-tty --quiet --pinentry-mode loopback --passphrase-file "$KEY_FILE" "$@"
}

rm -f "$PARTIAL"
pg_dump "$DB_URL" | run_gpg --symmetric --cipher-algo AES256 --output "$PARTIAL" \
  || fail "pg_dump or gpg stopped with an error"

# pg_dump writes this line last, so finding it proves the whole file decrypts.
run_gpg --decrypt "$PARTIAL" | tail -n 20 | grep -q 'PostgreSQL database dump complete' \
  || fail "the new file does not decrypt to a complete dump"

FINAL="$BACKUP_DIR/${SERVICE}_$(date +%Y%m%d_%H%M%S).sql.gpg"
chmod 0400 "$PARTIAL"
mv "$PARTIAL" "$FINAL"
echo "Backup complete and checked: $FINAL ($(du -h "$FINAL" | cut -f1))"

# Only this service's files, only after a good backup, never the newest KEEP_MIN.
if [ "$RETENTION_DAYS" -gt 0 ]; then
  ls -1t "$BACKUP_DIR/${SERVICE}"_*.sql* | tail -n +"$((KEEP_MIN + 1))" | while IFS= read -r old; do
    if [ -n "$(find "$old" -maxdepth 0 -mtime +"$RETENTION_DAYS")" ]; then
      rm -f "$old"
      echo "Removed old backup: $old"
    fi
  done
fi

#!/usr/bin/env bash
# Install or update the nightly database backup for the services you name, and
# only those. Run on the server from the repo root:
#   sudo bash deploy/install-backup.sh pf-dev
#
# Take a backup right away:
#   sudo systemctl start finlynq-backup@pf-dev.service
#
# Remove it again with:
#   sudo systemctl disable --now finlynq-backup@pf-dev.timer
#
# deploy.sh does NOT run this: re-run it after changing the backup files. The
# script and unit files are shared, so an update reaches every service that
# already has the timer enabled.

set -euo pipefail

if [ $# -eq 0 ]; then
  echo "ERROR: usage: install-backup.sh <service> [service...]" >&2
  exit 2
fi

for service in "$@"; do
  if [ "$(systemctl show "$service" -p LoadState --value)" != "loaded" ]; then
    echo "ERROR: no systemd service named '$service'" >&2
    exit 1
  fi
done

SRC_DIR="$(cd "$(dirname "$0")" && pwd)"
UNIT_DIR="/etc/systemd/system"

install -d -m 0755 -o root -g root /usr/local/lib/finlynq
install -m 0755 -o root -g root "$SRC_DIR/finlynq-backup.sh" /usr/local/lib/finlynq/finlynq-backup.sh
install -m 0644 "$SRC_DIR/finlynq-backup@.service" "$UNIT_DIR/finlynq-backup@.service"
install -m 0644 "$SRC_DIR/finlynq-backup@.timer" "$UNIT_DIR/finlynq-backup@.timer"
systemctl daemon-reload

for service in "$@"; do
  systemctl enable --now "finlynq-backup@$service.timer"
  echo "Backing up $service nightly. Log: journalctl -u finlynq-backup@$service"
done

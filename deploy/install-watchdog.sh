#!/usr/bin/env bash
# Install or update the hang watchdog for the services you name, and only those.
# Run on the server from the repo root:
#   sudo bash deploy/install-watchdog.sh pf-dev
#
# Remove it again with:
#   sudo systemctl disable --now finlynq-watchdog@pf-dev.timer
#
# deploy.sh does NOT run this: re-run it after changing the watchdog files.
# The script and unit files are shared, so an update reaches every service that
# already has the timer enabled.

set -euo pipefail

if [ $# -eq 0 ]; then
  echo "ERROR: usage: install-watchdog.sh <service> [service...]" >&2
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
install -m 0755 -o root -g root "$SRC_DIR/finlynq-watchdog.sh" /usr/local/lib/finlynq/finlynq-watchdog.sh
install -m 0644 "$SRC_DIR/finlynq-watchdog@.service" "$UNIT_DIR/finlynq-watchdog@.service"
install -m 0644 "$SRC_DIR/finlynq-watchdog@.timer" "$UNIT_DIR/finlynq-watchdog@.timer"
systemctl daemon-reload

for service in "$@"; do
  systemctl enable --now "finlynq-watchdog@$service.timer"
  echo "Watching $service. Log: journalctl -u finlynq-watchdog@$service"
done

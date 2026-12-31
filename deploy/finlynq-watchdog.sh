#!/usr/bin/env bash
#
# Hang watchdog for one Finlynq systemd service. Run every minute by
# finlynq-watchdog@<service>.timer; see deploy/install-watchdog.sh.
#
# Usage: finlynq-watchdog.sh <service>      e.g. finlynq-watchdog.sh pf-dev
#
# Why: systemd's Restart=always only sees a process that EXITS. A blocked event
# loop keeps the process alive and "active" while every request hangs
# (production, 2026-12-24 and 2026-12-25).
#
# What counts as a failure: /api/healthz gives no HTTP answer at all. Any
# answer, including 503 "database down", proves the event loop is running, and
# a restart would not fix the database, so it is logged and nothing restarts.
#
# It never acts on a service that is stopped, starting, or freshly started, so
# it stays out of the way of deploys and of someone stopping the app on purpose.

set -uo pipefail

SERVICE="${1:-}"
if ! [[ "$SERVICE" =~ ^[A-Za-z0-9_-]+$ ]]; then
  echo "ERROR: usage: finlynq-watchdog.sh <service>" >&2
  exit 2
fi

FAILURES_BEFORE_RESTART="${WATCHDOG_FAILURES:-3}"  # consecutive, one per minute
PROBE_TIMEOUT="${WATCHDOG_PROBE_TIMEOUT:-10}"      # seconds
STARTUP_GRACE="${WATCHDOG_STARTUP_GRACE:-180}"     # seconds after a start
STOP_WAIT="${WATCHDOG_STOP_WAIT:-25}"              # above the app's own 20s shutdown cap
MAX_RESTARTS="${WATCHDOG_MAX_RESTARTS:-3}"         # per RESTART_WINDOW
RESTART_WINDOW="${WATCHDOG_RESTART_WINDOW:-3600}"  # seconds
STATE_DIR="${WATCHDOG_STATE_DIR:-/run/finlynq-watchdog}"

FAIL_FILE="$STATE_DIR/$SERVICE.failures"   # "<pid> <count>"
RESTART_FILE="$STATE_DIR/$SERVICE.restarts" # one epoch second per line
mkdir -p "$STATE_DIR"

prop() { systemctl show "$SERVICE" -p "$1" --value; }
main_pid() { prop MainPID; }

if [ "$(prop ActiveState)" != "active" ]; then
  rm -f "$FAIL_FILE"
  exit 0
fi

PID="$(main_pid)"
NOW="$(date +%s)"
STARTED="$(date -d "$(prop ExecMainStartTimestamp)" +%s 2>/dev/null || echo "$NOW")"
if [ $(( NOW - STARTED )) -lt "$STARTUP_GRACE" ]; then
  rm -f "$FAIL_FILE"
  exit 0
fi

PORT="$(prop Environment | tr ' ' '\n' | sed -n 's/^PORT=//p' | tail -1)"
if ! [[ "$PORT" =~ ^[0-9]+$ ]]; then
  echo "ERROR: $SERVICE has no PORT in its systemd Environment; cannot check it" >&2
  exit 2
fi

STATUS="$(curl -s -o /dev/null --max-time "$PROBE_TIMEOUT" -w '%{http_code}' "http://127.0.0.1:$PORT/api/healthz")"
STATUS="${STATUS:-000}"

if [ "$STATUS" != "000" ]; then
  [ -f "$FAIL_FILE" ] && echo "$SERVICE is answering again (HTTP $STATUS)"
  [ "$STATUS" = "200" ] || echo "WARNING: $SERVICE answers HTTP $STATUS on /api/healthz; not a hang, not restarting"
  rm -f "$FAIL_FILE"
  exit 0
fi

# Failures only add up against the same process.
COUNT=0
if [ -f "$FAIL_FILE" ]; then
  read -r SEEN_PID SEEN_COUNT < "$FAIL_FILE"
  [ "$SEEN_PID" = "$PID" ] && COUNT="$SEEN_COUNT"
fi
COUNT=$(( COUNT + 1 ))
echo "$PID $COUNT" > "$FAIL_FILE"
echo "WARNING: $SERVICE (pid $PID) gave no answer within ${PROBE_TIMEOUT}s ($COUNT/$FAILURES_BEFORE_RESTART)"
[ "$COUNT" -ge "$FAILURES_BEFORE_RESTART" ] || exit 0

# A restart that keeps not helping is an outage for a person to look at.
RECENT=""
RECENT_COUNT=0
if [ -f "$RESTART_FILE" ]; then
  while read -r T; do
    if [ $(( NOW - T )) -lt "$RESTART_WINDOW" ]; then
      RECENT="$RECENT$T"$'\n'
      RECENT_COUNT=$(( RECENT_COUNT + 1 ))
    fi
  done < "$RESTART_FILE"
fi
if [ "$RECENT_COUNT" -ge "$MAX_RESTARTS" ]; then
  echo "ERROR: $SERVICE is still hanging after $RECENT_COUNT restarts in ${RESTART_WINDOW}s; leaving it alone, needs a person" >&2
  exit 1
fi

# A deploy or a person may have restarted it while we were probing.
if [ "$(main_pid)" != "$PID" ]; then
  rm -f "$FAIL_FILE"
  exit 0
fi

# Evidence first: the restart destroys it.
echo "--- $SERVICE state before restart"
ps -L -o tid,pcpu,time,stat,comm -p "$PID" 2>&1 | head -15 || true
ss -ltn "sport = :$PORT" 2>&1 || true

printf '%s%s\n' "$RECENT" "$NOW" > "$RESTART_FILE"
echo "RESTARTING $SERVICE: no answer to $COUNT checks in a row"
systemctl restart --no-block "$SERVICE"

# A blocked event loop never runs its SIGTERM handler, and systemd would wait
# 90s before killing it. Give a healthy shutdown time to finish, then kill.
for (( i = 0; i < STOP_WAIT; i++ )); do
  [ "$(main_pid)" = "$PID" ] || break
  sleep 1
done
if [ "$(main_pid)" = "$PID" ]; then
  echo "$SERVICE ignored SIGTERM for ${STOP_WAIT}s; killing it"
  systemctl kill --kill-whom=main --signal=SIGKILL "$SERVICE"
fi
rm -f "$FAIL_FILE"

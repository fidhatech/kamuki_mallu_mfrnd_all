#!/usr/bin/env bash
# deploy.sh <release dir> — make an extracted build live. Runs as root on the backend
# instance, called by fidha-release (boot and CI). Installs deps, flips the `current`
# symlink, restarts, health-checks, and rolls back to the previous release on failure.
set -euo pipefail
REL="$(cd "$1" && pwd)"
ROOT=/opt/fidha
# -e, not -f: on a fresh box `current` doesn't exist yet, and `readlink -f` still prints
# "/opt/fidha/current", so a failed first deploy "rolled back" to a link pointing at itself.
PREV="$(readlink -e "$ROOT/current" 2>/dev/null || true)"

(cd "$REL/backend" && npm ci --omit=dev --no-audit --no-fund)

switch_to() {
  ln -sfn "$1" "$ROOT/current.tmp" && mv -T "$ROOT/current.tmp" "$ROOT/current"
  systemctl restart fidha-backend
}

healthy() {
  # Startup loads secrets, connects Mongo and runs index migrations before listening.
  for i in $(seq 1 60); do
    curl -fsS -o /dev/null http://127.0.0.1:3000/ && return 0
    sleep 1
  done
  return 1
}

switch_to "$REL"
if healthy; then
  # TURN is what carries a call's audio/video between phones on mobile networks. Re-applied
  # on every release so a config fix reaches a box that bootstrapped long ago; a failure
  # here is loud but doesn't roll back a healthy API.
  bash "$REL/infra/deploy/coturn.sh" "$REL" || echo "warning: coturn setup failed — calls may have no audio/video" >&2
  echo "deploy ok: $(cat "$REL/REVISION" 2>/dev/null || basename "$REL")"
  # Keep the five newest releases for rollback.
  ls -1dt "$ROOT"/releases/*/ | tail -n +6 | xargs -r rm -rf
  exit 0
fi

echo "error: new release failed its health check — journalctl -u fidha-backend" >&2
journalctl -u fidha-backend -n 50 --no-pager >&2 || true
if [ -n "$PREV" ] && [ "$PREV" != "$REL" ]; then
  echo "rolling back to $PREV" >&2
  switch_to "$PREV"
  healthy && echo "rollback ok" >&2
fi
exit 1

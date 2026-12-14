#!/usr/bin/env bash
# Source once from og-publish.sh after setting D and S. Hold locks until process exit.
case "$S" in ''|*[!a-zA-Z0-9_-]*) echo 'og-publish: invalid game slug' >&2; exit 2;; esac
exec 5>"$D/.og-publish-game-$S.lock"
flock 5 || exit 1
# Slot 0 retains the old lock name for compatibility with an already-running publisher.
exec 8>"$D/.og-publish.lock"
exec 6>"$D/.og-publish-slot-1.lock"
while :; do
  if flock -n 8; then exec 6>&-; break; fi
  if flock -n 6; then exec 8>&-; break; fi
  sleep 1
done

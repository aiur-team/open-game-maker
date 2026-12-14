#!/usr/bin/env bash
# Is the code that runs the code on main? (core #1591; 11-29: publish fixes sat merged while the stack ran without
# them, auto-update ran 3-day-old code, Goblin Cellar main went unpublished for 8 days; each found by a person.)
# Prints one line per component that is behind, `STALE-CODE <component> behind=<m>m running=<sha9> main=<sha9> ...`,
# or `STALE-CODE none`. "behind" = now minus the commit time of the oldest main commit (first parent) the running copy lacks.
# Components: the stack checkout (alert past 60 min), each stack service started before the checkout last moved,
# a requested open-games core bump still unmerged after 180 min (bumps run on request since core #2086, so a pin
# behind main with no request is intended), and every game prod-freshness.py flags. Never the Netlify web app
# (deploys are capped hourly with quiet hours). The pin check is skipped while a bump runs (a process holds
# .core-bump.lock); games keep prod-freshness.py's own rule, since publishes run in their own folders with no lock.
set -u
STACK=${SHA_DRIFT_STACK:-$HOME/ogm-stack}
OG=${SHA_DRIFT_OG:-$HOME/games/open-games}
LIVE=${SHA_DRIFT_LIVE:-$HOME/.aiur/repo/its-everdred/open-game-maker-2000/executor}
PORTS=${SHA_DRIFT_PORTS-4300 4301 4302 10000}
FRESHNESS=${SHA_DRIFT_FRESHNESS-$(cd "$(dirname "$0")" && pwd)/prod-freshness.py}
REF=refs/remotes/sha-drift/main   # own ref, never FETCH_HEAD: og-local-ci fetches PR heads into shared checkouts (#1590)
now=$(date +%s)
lines=()

g() { git -C "$1" -c credential.helper='!gh auth git-credential' "${@:2}"; }
# Minutes since the oldest first-parent commit of $3 (main) that $2 (running) lacks; empty when none is missing.
behind() {
  local c; c=$(g "$1" rev-list --first-parent --reverse "$2..$3" 2>/dev/null | head -1)
  [ -n "$c" ] && echo $(((now - $(g "$1" log -1 --format=%ct "$c")) / 60))
}
hm() { date -u -d "@$1" +%H:%MZ; }

# 1. Stack checkout against core main.
if ! g "$STACK" fetch -q --no-write-fetch-head origin "+refs/heads/main:$REF" 2>/dev/null; then
  lines+=("STALE-CODE stack unknown: fetch of core main into $STACK failed")
else
  run=$(g "$STACK" rev-parse HEAD) main=$(g "$STACK" rev-parse "$REF")
  b=$(behind "$STACK" "$run" "$REF")
  [ -n "$b" ] && [ "$b" -gt 60 ] && lines+=("STALE-CODE stack behind=${b}m running=${run:0:9} main=${main:0:9}")
  # Each service must have started after the checkout last moved; auto-update restarts all four after its build,
  # so allow 30 min from the move for that build before calling a service stale.
  moved=$(g "$STACK" reflog -1 --date=unix HEAD 2>/dev/null | sed -nE 's/.*@\{([0-9]+)\}.*/\1/p')
  if [ -n "$moved" ] && [ $((now - moved)) -gt 1800 ]; then
    for p in $PORTS; do
      pid=$(ss -ltnpH "sport = :$p" 2>/dev/null | grep -oE 'pid=[0-9]+' | head -1 | cut -d= -f2)
      [ -n "$pid" ] || continue   # down or not ours: stack-health.sh reports a down port
      age=$(ps -o etimes= -p "$pid" 2>/dev/null | tr -d ' ')
      [ -n "$age" ] && [ $((now - age)) -lt "$moved" ] &&
        lines+=("STALE-CODE service:$p started-before-checkout running=${run:0:9} started=$(hm $((now - age))) checkout=$(hm "$moved")")
    done
  fi
fi

# 2. A requested core bump still unmerged after 180 min (auto-update removes the request once its bump merges).
# The bump in flight is found through /proc, never by taking its lock: the bump worker's `flock -n` would skip its run.
req="$LIVE/.core-bump-request" lock="$LIVE/.core-bump.lock"
bumping=$(find /proc/[0-9]*/fd -lname "$lock" 2>/dev/null | head -1)
if [ -f "$req" ] && [ -z "$bumping" ] && [ $((now - $(stat -c %Y "$req"))) -gt 10800 ] && [ -d "$OG" ]; then
  if g "$OG" fetch -q --no-write-fetch-head origin "+refs/heads/main:$REF" 2>/dev/null &&
    pin=$(g "$OG" show "$REF:vendor/core.json" 2>/dev/null | grep -oE '"sha": *"[0-9a-f]{40}"' | head -1 | grep -oE '[0-9a-f]{40}'); then
    main=$(g "$STACK" rev-parse "$REF" 2>/dev/null) b=$(behind "$STACK" "$pin" "$REF")
    lines+=("STALE-CODE open-games-core-pin behind=${b:-0}m running=${pin:0:9} main=${main:0:9} request $(hm "$(stat -c %Y "$req")"): $(head -c 120 "$req")")
  else
    lines+=("STALE-CODE open-games-core-pin unknown: cannot read vendor/core.json on open-games main; request $(head -c 120 "$req")")
  fi
fi

# 3. Games whose merged work is not live, as prod-freshness.py judges it (its own P0 rule).
if [ -n "$FRESHNESS" ] && [ -f "$FRESHNESS" ]; then
  while IFS= read -r l; do
    case "$l" in
      "P0 prod-freshness:"*) lines+=("STALE-CODE games unknown: ${l#P0 prod-freshness: }") ;;
      "P0 "*) s=${l#P0 }; lines+=("STALE-CODE game:${s%%:*} ${s#*: }") ;;
    esac
  done < <(timeout 120 python3 -I "$FRESHNESS" 2>&1)
fi

if [ ${#lines[@]} -eq 0 ]; then echo "STALE-CODE none"; else printf '%s\n' "${lines[@]}"; fi

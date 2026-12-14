#!/usr/bin/env bash
# Design-parity merge advice (core #2064), called by og-local-ci.sh after the build steps.
# Usage: og-design-parity.sh <tree> <base> <pr> [game...]. Always exits 0: Kevin 2026-12-08 picked "Advise only"
# (core #2154), so differences are printed in the log and never make the PR red.
# Kevin 2026-12-05: "make sure these new gates don't slow down or block unrelated tickets, only prototypes that have
# mocks already". A PR whose games record no design source (review/decisions.json `source`) exits 0 before anything
# runs; one that touches no designed screen exits 0 after one `gm design changed`.
set -uo pipefail
W=$1 base=$2 P=$3; shift 3
GM=${OG_DESIGN_GM:-$HOME/ogm-stack/packages/gm-cli/dist/index.js}
designed=" "; for g in "$@"; do grep -qs '"source"' "$W/games/$g/review/decisions.json" && designed+="$g "; done
[ "$designed" = " " ] && exit 0
for c in changed parity; do
  [ -f "${GM%/index.js}/commands/design/$c.js" ] || { echo "== design-parity: $GM has no design $c; rebuild the stack"; exit 0; }
done
screens=$(cd "$W" && node "$GM" design changed "$base") || { echo "== design-parity: could not list touched screens"; exit 0; }
while read -r g s; do
  [ -n "$s" ] && [[ "$designed" == *" $g "* ]] || continue
  log=/tmp/og-ci-$P-$g-parity-$s.log; echo "== $g design-parity $s"
  (cd "$W/games/$g" && node "$GM" design parity --game "$g" --screen "$s" --dist dist) > "$log" 2>&1 && { tail -3 "$log"; continue; }
  tail -15 "$log"
  echo "== $g design-parity $s differs (advisory)"
done <<< "$screens"
exit 0

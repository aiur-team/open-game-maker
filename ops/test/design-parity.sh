#!/usr/bin/env bash
# og-design-parity.sh (core #2064): an off-design PR to a designed screen is reported but never fails og-local-ci
# (Kevin 2026-12-08, "Advise only", core #2154); and, per Kevin 2026-12-05 ("make sure these new gates don't slow down or block unrelated tickets, only
# prototypes that have mocks already"), a PR to a game with no design source runs nothing at all.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
# shellcheck source=ops/test/lib.sh
source "$root/ops/test/lib.sh"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/design-parity.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
gate="$root/ops/patches/og-design-parity.sh"
W=$tmp/tree calls=$tmp/calls
mkdir -p "$W/games/blobs/review" "$W/games/blobs/dist" "$W/games/dusk/review" "$tmp/gm/commands/design"
printf '{"screens":{"title":{"target":"review/t.png"}}}\n' > "$W/games/dusk/review/decisions.json"
printf '{"screens":{"versus-play":{"target":"review/v.png","source":"design/v/index.html"}}}\n' > "$W/games/blobs/review/decisions.json"
touch "$tmp/gm/commands/design/changed.js" "$tmp/gm/commands/design/parity.js"
# Stub stack gm: `design changed` prints $STUB_SCREENS, `design parity` exits $STUB_PARITY; every call is logged.
cat > "$tmp/gm/index.js" <<'EOF'
import fs from 'node:fs';
fs.appendFileSync(process.env.CALLS, process.argv.slice(2).join(' ') + '\n');
if (process.argv[3] === 'changed') process.stdout.write(process.env.STUB_SCREENS);
process.exit(process.argv[3] === 'parity' ? Number(process.env.STUB_PARITY) : 0);
EOF
export OG_DESIGN_GM=$tmp/gm/index.js CALLS=$calls
run() { : > "$calls"; set +e; STUB_SCREENS=$1 STUB_PARITY=$2 bash "$gate" "$W" base 99 "${@:3}" > "$tmp/out" 2>&1; status=$?; set -e; }

# A UI PR to a game whose screens have no design source passes without a single gm call.
run 'dusk title' 1 dusk
assert_eq 0 "$status" "no-mock PR must pass"; assert_eq "" "$(cat "$calls")" "no-mock PR must run nothing"
run '' 1
assert_eq 0 "$status"; assert_eq "" "$(cat "$calls")" "docs-only PR must run nothing"
# A designed game whose PR touches no designed screen runs only the cheap scope check.
run '' 1 blobs dusk
assert_eq 0 "$status"; assert_eq "design changed base" "$(cat "$calls")"
# Touching the designed screen runs parity; on-design passes quietly, off-design is reported and still passes.
run 'blobs versus-play' 0 blobs
assert_eq 0 "$status" "on-design PR must pass"
assert_eq $'design changed base\ndesign parity --game blobs --screen versus-play --dist dist' "$(cat "$calls")"
run 'blobs versus-play' 1 blobs
assert_eq 0 "$status" "off-design PR must not be blocked"
assert_grep '== blobs design-parity versus-play differs (advisory)' "$tmp/out"
# A stack gm without the parity commands says so and does not block.
rm "$tmp/gm/commands/design/parity.js"
run 'blobs versus-play' 0 blobs
assert_eq 0 "$status" "missing parity tool must not block"; assert_grep 'has no design parity' "$tmp/out"
echo "design-parity: ok"

#!/usr/bin/env bash
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
repo="$scratch/checkout with spaces"
scratch_tools=$scratch/home/.local/state/ogm/scratch
mkdir -p "$repo/packages/gm-cli/dist" "$repo/ops/bin" "$scratch_tools"
printf '%s\n' '{"type":"module"}' > "$repo/package.json"
export HOME=$scratch/home OGM_QA_ROOT="$scratch/private qa" HEAVY_CALLS=$scratch/heavy-calls SESSION_CALLS=$scratch/session-calls
cat > "$scratch_tools/heavy-run.sh" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$HEAVY_CALLS"
exec "$@"
SH
chmod +x "$scratch_tools/heavy-run.sh"
cat > "$repo/packages/gm-cli/dist/index.js" <<'JS'
import { existsSync, readFileSync } from 'node:fs';
if (process.env.OGM_QA_ALLOW_PUBLIC) process.exit(90);
if (process.env.NEED_SESSION) {
  const path = process.env.SESSION_CALLS;
  const renewed = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (!renewed.includes('player --player\n') || !renewed.includes('maker\n')) process.exit(75);
}
console.log(JSON.stringify([process.cwd(), process.umask(), ...process.argv.slice(2)]));
process.exitCode = Number(process.env.SCREENSHOT_EXIT || 0);
JS
cat > "$repo/ops/bin/ogm-qa-session" <<'SH'
#!/usr/bin/env bash
printf '%s\n' maker >> "$SESSION_CALLS"
exit "${MAKER_SESSION_RC:-0}"
SH
cat > "$repo/ops/bin/ogm-qa-health-sessions" <<'SH'
#!/usr/bin/env bash
printf 'player %s\n' "$*" >> "$SESSION_CALLS"
exit "${PLAYER_SESSION_RC:-0}"
SH
chmod +x "$repo/ops/bin/ogm-qa-session" "$repo/ops/bin/ogm-qa-health-sessions"

run="$test_dir/../bin/ogm-qa-screenshot-refresh"
rc=0
SCREENSHOT_EXIT=1 OGM_QA_ALLOW_PUBLIC=1 "$run" --repo "$repo" > "$scratch/call" || rc=$?
assert_eq 1 "$rc" 'the service reports stale site screenshots'
assert_eq "$(printf '%s\n' timeout --kill-after=30s 30m node "$repo/packages/gm-cli/dist/index.js" qa screenshot-refresh --out "$OGM_QA_ROOT/screenshots")" \
  "$(cat "$HEAVY_CALLS")" 'the capture job goes through the heavy runner'
assert_eq "[\"$repo\",63,\"qa\",\"screenshot-refresh\",\"--out\",\"$OGM_QA_ROOT/screenshots\"]" \
  "$(cat "$scratch/call")" 'capture uses the deployed checkout and a private umask'
[[ ! -e $SESSION_CALLS ]] || fail 'a stale screenshot must not renew the session'

NEED_SESSION=1 "$run" --repo "$repo" > "$scratch/retried"
assert_eq $'player --player\nmaker' "$(cat "$SESSION_CALLS")" 'only the screenshot player and maker sessions are renewed'
cmp "$scratch/call" "$scratch/retried"

: > "$SESSION_CALLS"
rc=0
SCREENSHOT_EXIT=75 "$run" --repo "$repo" > "$scratch/expired" || rc=$?
assert_eq 75 "$rc" 'a repeated session failure remains visible'
assert_eq $'player --player\nmaker' "$(cat "$SESSION_CALLS")" 'a repeated session failure does not renew in a loop'

: > "$SESSION_CALLS"
rc=0
SCREENSHOT_EXIT=75 PLAYER_SESSION_RC=1 MAKER_SESSION_RC=1 "$run" --repo "$repo" > "$scratch/renewal-failed" || rc=$?
assert_eq 75 "$rc" 'session provisioning failures still report a temporary QA problem'
assert_eq $'player --player\nmaker' "$(cat "$SESSION_CALLS")" 'both roles get one renewal attempt'
assert_eq 1 "$(wc -l < "$scratch/renewal-failed")" 'the command does not retry when both renewals failed'

rm -- "$scratch_tools/heavy-run.sh"
INVOCATION_ID=test "$run" --repo "$repo" > "$scratch/service-call"
cmp "$scratch/call" "$scratch/service-call"
rc=0
env -u INVOCATION_ID "$run" --repo "$repo" > "$scratch/no-runner" 2>&1 || rc=$?
assert_eq 75 "$rc" 'manual capture without the host runner reports a temporary failure'
assert_grep 'start ogm-qa-screenshot-refresh.service' "$scratch/no-runner"
printf 'qa-screenshot-refresh: ok\n'

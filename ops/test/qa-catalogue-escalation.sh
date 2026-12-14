#!/usr/bin/env bash
# A catalogue check that keeps ending incomplete must still reach a failing verdict that names its cause.
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
repo=$scratch/repo
git init -q "$repo"
for message in web api-1 api-2 api-3 api-4; do
  git -C "$repo" -c user.name=Test -c user.email=test@example.invalid commit -q --allow-empty -m "$message"
done
ln -s "$(git -C "$test_dir" rev-parse --show-toplevel)/ops" "$repo/ops"
web=$(git -C "$repo" rev-parse HEAD~4)
cat > "$scratch/systemctl" <<'SH'
#!/usr/bin/env bash
exit 0
SH
# The API answers 503 while its card index rebuilds, so every audit ends incomplete (exit 3).
cat > "$scratch/gm" <<'SH'
#!/usr/bin/env bash
printf 'qa catalogue-check: asset request for t1:pack/track@v1 returned 503: catalogue index unavailable; retry required\n' >&2
exit 3
SH
cat > "$scratch/identity" <<'SH'
#!/usr/bin/env bash
cat "$IDENTITY"
SH
chmod +x "$scratch/systemctl" "$scratch/gm" "$scratch/identity"
export OGM_QA_ROOT=$scratch/state OGM_SYSTEMCTL=$scratch/systemctl OGM_QA_GM=$scratch/gm OGM_QA_SESSION_CMD=/bin/true
export OGM_QA_IDENTITY_CMD=$scratch/identity IDENTITY=$scratch/identity.txt HS_ATTENTION=$scratch/attention
log=$OGM_QA_ROOT/catalogue/$web.log
requests() { find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l; }

# Each attempt lands on a restarted API: a new deployment generation for the same web trigger.
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$web"
for api in 1 2; do
  printf '%s %s\n' "$web" "$(git -C "$repo" rev-parse "HEAD~$((4 - api))")" > "$IDENTITY"
  "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
done
assert_eq 1 "$(requests)" 'two incomplete attempts are retried, not a verdict'
[[ ! -e $HS_ATTENTION ]] || fail 'an intermediate incomplete attempt raises no attention'
printf '%s %s\n' "$web" "$(git -C "$repo" rev-parse HEAD~1)" > "$IDENTITY"
"$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(requests)" 'the third incomplete attempt ends the request'
assert_grep 'catalogue verdict fail: no verdict after 3 attempts' "$log"
assert_grep "qa-catalogue-check triggered by $web failed: no verdict after 3 attempts in 0 min: qa catalogue-check: asset request for t1:pack/track@v1 returned 503: catalogue index unavailable" "$HS_ATTENTION"
assert_eq 1 "$(wc -l < "$HS_ATTENTION")" 'one attention line per verdict'

# An hour without a verdict also fails, even before the third attempt.
export OGM_QA_ROOT=$scratch/hour HS_ATTENTION=$scratch/hour-attention
log=$OGM_QA_ROOT/catalogue/$web.log
printf '%s %s\n' "$web" "$web" > "$IDENTITY"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$web"
"$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
printf '%s 1\n' "$(($(date +%s) - 3700))" > "$OGM_QA_ROOT/catalogue/incomplete.$web"
printf '%s %s\n' "$web" "$(git -C "$repo" rev-parse HEAD)" > "$IDENTITY"
"$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(requests)" 'an hour of incomplete attempts ends the request'
assert_grep 'no verdict after 2 attempts in 61 min' "$HS_ATTENTION"

# A verdict that cannot be reported keeps its request and its count for the next run.
export OGM_QA_ROOT=$scratch/unreported HS_ATTENTION=
printf '%s %s\n' "$web" "$web" > "$IDENTITY"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$web"
for api in 1 2 3; do
  printf '%s %s\n' "$web" "$(git -C "$repo" rev-parse "HEAD~$((4 - api))")" > "$IDENTITY"
  set +e
  "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo" 2> /dev/null
  rc=$?
  set -e
done
assert_eq 70 "$rc" 'an unreportable verdict is retained'
assert_eq 1 "$(requests)" 'the unreported request stays queued'
printf '%s %s\n' "$web" "$(git -C "$repo" rev-parse HEAD)" > "$IDENTITY"
HS_ATTENTION=$scratch/late-attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(requests)" 'the reported verdict ends the request'
assert_grep 'no verdict after 4 attempts' "$scratch/late-attention"
printf 'qa-catalogue-escalation: ok\n'

#!/usr/bin/env bash
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
cat > "$scratch/systemctl" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS.systemctl"
exit "${SYSTEMCTL_RC:-0}"
SH
cat > "$scratch/gm" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS.gm"
printf 'audit output\n'
[[ -z ${CATALOGUE_HANG:-} ]] || sleep 30
exit "${CATALOGUE_RC:-0}"
SH
chmod +x "$scratch/systemctl" "$scratch/gm"
cat > "$scratch/initial-identity" <<'SH'
#!/usr/bin/env bash
for request in "$OGM_QA_ROOT"/catalogue-requests/tick.*; do
  read -r test_sha _ < "$request"
  printf '%s %s\n' "$test_sha" "$test_sha"
  exit 0
done
exit 1
SH
chmod +x "$scratch/initial-identity"
export OGM_QA_IDENTITY_CMD=$scratch/initial-identity
export OGM_QA_ROOT=$scratch/state OGM_SYSTEMCTL=$scratch/systemctl OGM_QA_GM=$scratch/gm OGM_QA_SESSION_CMD=/bin/true CALLS=$scratch/calls
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha abcdef1234560000000000000000000000000000
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha abcdef1234570000000000000000000000000000
assert_eq 2 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'requests remain durable while the worker runs'
assert_grep '--user start --no-block ogm-qa-catalogue.service' "$CALLS.systemctl"
set +e
OGM_QA_ATTENTION=$scratch/attention SYSTEMCTL_RC=1 "$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha abcdef1234580000000000000000000000000000
rc=$?
set -e
assert_eq 1 "$rc" 'failed activation is reported'
assert_grep 'worker could not start; request retained' "$scratch/attention"
set +e
OGM_QA_ATTENTION=$scratch/attention CATALOGUE_RC=2 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
rc=$?
set -e
assert_eq 0 "$rc" 'an intermediate infrastructure error is not a verdict'
assert_eq 3 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'failed work stays queued'
: > "$CALLS.gm"
"$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 3 "$(wc -l < "$CALLS.gm")" 'each request receives an audit'
assert_eq 0 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'completed requests leave the queue'
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha abcdef1234590000000000000000000000000000
set +e
CATALOGUE_RC=1 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
rc=$?
set -e
assert_eq 70 "$rc" 'a failure without an attention destination is retained'
assert_eq 1 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'an unreported failure stays queued'
OGM_QA_ATTENTION=$scratch/attention CATALOGUE_RC=1 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 2 "$(grep -c 'audit output' "$OGM_QA_ROOT/catalogue/abcdef1234590000000000000000000000000000.log")" 'retry preserves the earlier attempt log'
assert_grep 'qa-catalogue-check triggered by abcdef1234590000000000000000000000000000 failed or needs retry' "$scratch/attention"
assert_eq 0 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'a reported catalogue failure is not retried forever'
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha abcdef1234600000000000000000000000000000
set +e
OGM_QA_ATTENTION=$scratch/attention OGM_QA_CATALOGUE_IDLE_SEC=1 CATALOGUE_HANG=1 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
rc=$?
set -e
assert_eq 0 "$rc" 'a wedged audit remains queued'
assert_eq 1 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'the timed-out audit stays queued'
"$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'a later activation can retry and finish'
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha abcdef1234610000000000000000000000000000
set +e
OGM_QA_ATTENTION=$scratch/attention CATALOGUE_RC=3 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
rc=$?
set -e
assert_eq 0 "$rc" 'an interrupted audit remains queued'
assert_eq 1 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'the changed-deployment audit remains queued'
set +e
OGM_QA_ATTENTION=$scratch/attention OGM_QA_SESSION_CMD=/bin/false "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
rc=$?
set -e
assert_eq 0 "$rc" 'a failed session refresh is retried'
assert_eq 1 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'session failure retains the request'
set +e
OGM_QA_ATTENTION=$scratch/attention OGM_QA_GM=$scratch/missing "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
rc=$?
set -e
assert_eq 0 "$rc" 'the third failure produces a verdict'
assert_eq 0 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'exhausted request leaves the queue'
assert_eq 1 "$(grep -c 'triggered by abcdef1234610000000000000000000000000000 failed' "$scratch/attention")" 'one failure is reported'
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha abcdef1234610000000000000000000000000000
OGM_QA_ATTENTION=$scratch/attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 1 "$(grep -c 'triggered by abcdef1234610000000000000000000000000000 failed' "$scratch/attention")" 'same SHA cannot restart exhausted work'
cat > "$scratch/identity" <<'SH'
#!/usr/bin/env bash
cat "$CALLS.identity"
SH
chmod +x "$scratch/identity"
export OGM_QA_IDENTITY_CMD=$scratch/identity
# CI checks out a shallow merge commit, so supply the history these cases need.
fixture_repo=$scratch/fixture-repo
git init -q "$fixture_repo"
git -C "$fixture_repo" -c user.name=Test -c user.email=test@example.invalid commit -q --allow-empty -m first
git -C "$fixture_repo" -c user.name=Test -c user.email=test@example.invalid commit -q --allow-empty -m second
ln -s "$repo/ops" "$fixture_repo/ops"
repo=$fixture_repo
head_sha=$(git -C "$repo" rev-parse HEAD)
parent_sha=$(git -C "$repo" rev-parse HEAD^)
: > "$CALLS.gm"
printf '%s %s\n' "$head_sha" "$head_sha" > "$CALLS.identity"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "${head_sha:0:12}"
"$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha"
"$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 1 "$(wc -l < "$CALLS.gm")" 'SHA aliases share a deployment verdict'
printf '%s %s\n' "$parent_sha" "$head_sha" > "$CALLS.identity"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha"
"$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
printf '%s %s\n' "$head_sha" "$head_sha" > "$CALLS.identity"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha"
"$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 3 "$(wc -l < "$CALLS.gm")" 'changed deployment identities and rollback receive fresh verdicts'
export OGM_QA_ROOT=$scratch/alternating
printf '%s %s\n' "$head_sha" "$head_sha" > "$CALLS.identity"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha"
OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/attention CATALOGUE_RC=3 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
OGM_QA_ATTENTION=$scratch/attention CATALOGUE_RC=3 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/attention CATALOGUE_RC=3 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'intermittent identity failures share the retry budget'
assert_eq 1 "$(grep -c "triggered by $head_sha failed" "$scratch/attention")" 'alternating identity emits one verdict'
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha"
OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'an exhausted SHA does not restart during an identity outage'
assert_eq 1 "$(grep -c "triggered by $head_sha failed" "$scratch/attention")" 'identity outage does not duplicate the verdict'
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$parent_sha"
for attempt in 1 2 3; do
  OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
done
assert_eq 1 "$(grep -c "triggered by $parent_sha failed" "$scratch/attention")" 'rollback during identity outage is not silently discarded'
export OGM_QA_ROOT=$scratch/not-yet-active
printf '%s %s\n' "$parent_sha" "$parent_sha" > "$CALLS.identity"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha"
OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
OGM_QA_ATTENTION=$scratch/attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'unknown and inactive identities share one retry budget'
export OGM_QA_ROOT=$scratch/rollback-identity-outage
printf '%s %s\n' "$parent_sha" "$head_sha" > "$CALLS.identity"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$parent_sha"
for attempt in 1 2 3; do
  OGM_QA_ATTENTION=$scratch/attention CATALOGUE_RC=3 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
done
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$parent_sha"
OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'identity outage does not restart the exhausted SHA'
assert_grep 'catalogue verdict incomplete: deployment identity unavailable' "$OGM_QA_ROOT/catalogue/$parent_sha.log"
export OGM_QA_ROOT=$scratch/rollback-event
printf '%s %s\n' "$parent_sha" "$head_sha" > "$CALLS.identity"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$parent_sha" --event web-old-a
for attempt in 1 2 3; do
  OGM_QA_ATTENTION=$scratch/attention CATALOGUE_RC=3 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
done
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$parent_sha" --event api-b-a
for attempt in 1 2 3; do
  OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
done
assert_eq 0 "$(find "$OGM_QA_ROOT/catalogue-requests" -type f | wc -l)" 'distinct rollback gets a bounded failure verdict'
assert_grep 'deployment identity unavailable' "$OGM_QA_ROOT/catalogue/$parent_sha.log"
export OGM_QA_ROOT=$scratch/pre-upload
printf '%s %s\n' "$parent_sha" "$parent_sha" > "$CALLS.identity"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha" --event api-a-b
for attempt in 1 2 3; do
  OGM_QA_ATTENTION=$scratch/pre-upload-attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
done
printf '%s %s\n' "$head_sha" "$head_sha" > "$CALLS.identity"
: > "$CALLS.gm"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha" --event web-a-b
OGM_QA_ATTENTION=$scratch/pre-upload-attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 1 "$(wc -l < "$CALLS.gm")" 'an exhausted pre-upload request cannot suppress the deployed audit'
export OGM_QA_ROOT=$scratch/duplicate-sources
: > "$scratch/duplicate-attention"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha" --event api-a-b
for attempt in 1 2 3; do
  OGM_QA_ATTENTION=$scratch/duplicate-attention CATALOGUE_RC=3 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
done
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha" --event web-a-b
OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/duplicate-attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 1 "$(wc -l < "$scratch/duplicate-attention")" 'duplicate sources for one deployment do not create another verdict'
export OGM_QA_ROOT=$scratch/duplicate-passed
: > "$scratch/passed-attention"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha" --event api-a-b
OGM_QA_ATTENTION=$scratch/passed-attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha" --event web-a-b
OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/passed-attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(wc -l < "$scratch/passed-attention")" 'an identity outage does not turn a passed deployment into a failure'
export OGM_QA_ROOT=$scratch/duplicate-components
printf '%s %s\n' "$parent_sha" "$head_sha" > "$CALLS.identity"
: > "$scratch/component-attention"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha" --event api-a-b
for attempt in 1 2 3; do
  OGM_QA_ATTENTION=$scratch/component-attention CATALOGUE_RC=3 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
done
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$parent_sha" --event web-x-a
OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/component-attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 1 "$(wc -l < "$scratch/component-attention")" 'different source SHAs on the same tuple share a verdict'
export OGM_QA_ROOT=$scratch/rollback-during-retry
printf '%s %s\n' "$parent_sha" "$head_sha" > "$CALLS.identity"
: > "$scratch/rollback-attention"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha" --event api-a-b
for attempt in 1 2; do
  OGM_QA_ATTENTION=$scratch/rollback-attention CATALOGUE_RC=3 "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
done
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$parent_sha" --event api-b-a
OGM_QA_IDENTITY_CMD=/bin/false OGM_QA_ATTENTION=$scratch/rollback-attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(wc -l < "$scratch/rollback-attention")" 'a new rollback does not consume the previous deployment retry budget'
export OGM_QA_ROOT=$scratch/component-check
: > "$CALLS.gm"
printf '%s %s\n' "$head_sha" "$parent_sha" > "$CALLS.identity"
"$repo/ops/bin/ogm-qa-catalogue-queue" --repo "$repo" --sha "$head_sha" --event api-a-b
OGM_QA_ATTENTION=$scratch/attention "$repo/ops/bin/ogm-qa-catalogue-drain" --repo "$repo"
assert_eq 0 "$(wc -l < "$CALLS.gm")" 'an API event does not audit the old API when web is ahead'
printf 'qa-catalogue-queue: ok\n'

#!/usr/bin/env bash
# A retry sweep wakes the Executor once while it remains broken, and can alert again after recovery.
: > "$attention"
OGM_TEST_RC=1 "$hook" --publish-sweep --repo "$stack" --attention "$attention" > "$scratch/out" || :
OGM_TEST_RC=1 "$hook" --publish-sweep --repo "$stack" --attention "$attention" > "$scratch/out" || :
assert_eq 1 "$(wc -l < "$attention")" 'repeated sweep failures raise one attention line'
OGM_TEST_RC=0 "$hook" --publish-sweep --repo "$stack" --attention "$attention" > "$scratch/out"
OGM_TEST_RC=1 "$hook" --publish-sweep --repo "$stack" --attention "$attention" > "$scratch/out" || :
assert_eq 2 "$(wc -l < "$attention")" 'a new failure after recovery raises attention again'
rm -f -- "$attention"

# One unresolved gap must not suppress attention for a different build.
OGM_TEST_RC=0 "$hook" --publish-sweep --repo "$stack" --attention "$attention" > "$scratch/out"
OGM_TEST_RC=1 OGM_TEST_GAPS='prototype review missing for alpha build first' "$hook" --publish-sweep --repo "$stack" --attention "$attention" > "$scratch/out" || :
OGM_TEST_RC=1 OGM_TEST_GAPS=$'prototype review missing for alpha build first\nprototype review missing for beta build second' "$hook" --publish-sweep --repo "$stack" --attention "$attention" > "$scratch/out" || :
assert_eq 2 "$(wc -l < "$attention")" 'a new review gap raises its own attention'
assert_grep 'build alpha first' "$attention"
assert_grep 'build beta second' "$attention"
OGM_TEST_RC=1 OGM_TEST_GAPS=$'prototype review missing for alpha build first\nprototype review missing for beta build second\ncould not retry prototype review 11111111-1111-4111-8111-111111111111' "$hook" --publish-sweep --repo "$stack" --attention "$attention" > "$scratch/out" || :
assert_eq 3 "$(wc -l < "$attention")" 'an outbox I/O failure gets its own attention even with existing gaps'
assert_grep 'post 11111111-1111-4111-8111-111111111111' "$attention"
rm -f -- "$attention"

# A recovery play and the publish hook must not write the same build's evidence at once.
mkdir -p "$OGM_QA_ROOT/review-play-locks"
exec 8>"$OGM_QA_ROOT/review-play-locks/blobs-build_1.lock"
flock -n 8
: > "$scratch/calls"
OGM_QA_HOST_RETRY_SEC=0 OGM_TEST_RC=0 "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" > "$scratch/out" || :
assert_not_grep 'game-play ' "$scratch/calls"
flock -u 8
rm -f -- "$attention"

# Bad usage.
set +e
"$hook" "$base" > /dev/null 2>&1
rc=$?
set -e
assert_eq 64 "$rc" 'one commit is bad usage'

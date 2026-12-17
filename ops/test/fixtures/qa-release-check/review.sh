#!/usr/bin/env bash
touch "$scratch/review-waiting"
rc=0
check --sweep || rc=$?
assert_eq 75 "$rc" 'an inconclusive held review play remains a failed sweep'
assert_eq fixed "$(cat "$scratch/review-plays")" 'a review held after promotion gets a play'
check --sweep
assert_eq fixed "$(cat "$scratch/review-plays")" 'an inconclusive review play has a cooldown'
touch "$scratch/review-play-available"
touch -d '6 minutes ago' "$OGM_QA_ROOT/release-checks/review-play/g1"
check --sweep
check --sweep
assert_eq $'fixed\nfixed' "$(cat "$scratch/review-plays")" 'the sweep retries until the review has recorded evidence'

touch "$scratch/private-review-waiting"
check --sweep
assert_eq $'fixed\nfixed\nprivate' "$(cat "$scratch/review-plays")" 'an intentionally skipped private build gets its missing phone play'
touch -d '6 minutes ago' "$OGM_QA_ROOT/release-checks/review-play/g2"
touch "$scratch/review-tracker-down"
rc=0
check --sweep || rc=$?
assert_eq 75 "$rc" 'a review post that could not reach the tracker remains retryable'
rm "$scratch/review-tracker-down"
check --sweep
assert_eq private "$(cat "$scratch/review-retry-attempts")" 'a failed review post has a cooldown'
touch -d '6 minutes ago' "$OGM_QA_ROOT/release-checks/review-play/g2"
check --sweep
check --sweep
assert_eq $'private\nprivate' "$(cat "$scratch/review-retry-attempts")" 'stored proof retries the held review without another play'
assert_eq $'fixed\nfixed\nprivate' "$(cat "$scratch/review-plays")" 'posting existing phone evidence performs no new play'

# A review whose original phone play failed during an API restart must be retried even with release checks disabled.
touch "$scratch/disable-release-check" "$scratch/review-waiting"
touch -d '6 minutes ago' "$OGM_QA_ROOT/release-checks/review-play/g1"
printf '#!/usr/bin/env bash\nexit 70\n' > "$scratch/failed-play"
chmod +x "$scratch/failed-play"
rc=0
OGM_QA_GAME_PLAY="$scratch/failed-play" OGM_GAME_RELEASE_CHECK=0 check --review-sweep || rc=$?
assert_eq 75 "$rc" 'a crashed held review play reports an incomplete sweep'
touch -d '6 minutes ago' "$OGM_QA_ROOT/release-checks/review-play/g1"
mkdir -p "$OGM_QA_ROOT/review-play-locks"
exec 8>"$OGM_QA_ROOT/review-play-locks/example-fixed.lock"
flock -n 8
OGM_GAME_RELEASE_CHECK=0 check --review-sweep
[[ -e $scratch/review-waiting ]] || fail 'a running publish play must not be started a second time'
flock -u 8
touch -d '6 minutes ago' "$OGM_QA_ROOT/release-checks/review-play/g1"
OGM_GAME_RELEASE_CHECK=0 check --review-sweep
[[ ! -e $scratch/review-waiting ]] || fail 'disabled release checks must not strand a held prototype review'
assert_eq $'fixed\nfixed\nprivate\nfixed' "$(cat "$scratch/review-plays")" 'review-only sweep retries the missing phone play'
rm "$scratch/disable-release-check"

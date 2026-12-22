# Sourced by publish-check.sh with its synthetic host and repository.
# The single-PR route reworks a gate refusal and never asks GitHub to merge it.
cat > "$executor/og-local-ci.sh" <<'SH'
#!/usr/bin/env bash
printf 'sidecar %s\n' "$OG_PUBLISH_CHECK_LOG" >> "$CALLS"
printf '0\n%s\n' "${FAKE_SELECTION:-alpha}" > "$(dirname "$0")/.og-ci-$1.selection"
if [ "${FAKE_CI_OK:-0}" = 1 ]; then
  printf '%s\n' "$TESTED_HEAD" > "$(dirname "$0")/.og-ci-$1.sha"
  exit 0
fi
printf '%s\n' "$FAIL_REASON" > "$OG_PUBLISH_CHECK_LOG"
printf '%s\n' "$TESTED_HEAD" > "$(dirname "$0")/.og-ci-$1.sha"
exit "${FAIL_STATUS:-6}"
SH
chmod +x "$executor/og-local-ci.sh"
export FAIL_REASON='games/alpha/docs/token.md: token-like string at line 1'
export TESTED_HEAD="$token"
export FAKE_SELECTION=$'alpha\nbeta'
: > "$CALLS"
rc=0
"$executor/og-merge.sh" 123 > "$tmp/merge.log" 2>&1 || rc=$?
[ "$rc" = 1 ]
grep -Fq "rework 88 PR #123 cannot publish: $FAIL_REASON" "$CALLS"
reject_match '^gh pr merge ' "$CALLS"
sidecar=$(sed -n 's/^sidecar //p' "$CALLS")
if [ -e "$sidecar" ]; then echo 'release sidecar was not removed' >&2; exit 1; fi
if [ "${OGM_PUBLISH_CHECK_SMOKE:-0}" = 1 ]; then
  : > "$CALLS"
  rc=0
  FAKE_CI_OK=1 VISIBILITY=public TESTED_HEAD="$visibility_head" FAKE_SELECTION=alpha \
    "$executor/og-merge.sh" 125 > "$tmp/single-smoke-refusal.log" 2>&1 || rc=$?
  [ "$rc" = 1 ]
  grep -Fq 'source maps leak source on public repositories' "$CALLS"
  reject_match '^gh pr merge ' "$CALLS"
  : > "$CALLS"
  FAKE_CI_OK=1 FAKE_MERGE_SUCCESS=1 FAKE_MERGE_HEAD="$clean" TESTED_HEAD="$clean" FAKE_SELECTION=alpha \
    "$executor/og-merge.sh" 124 > "$tmp/single-smoke-success.log" 2>&1
  grep -Fq "gh pr merge 124 --merge --match-head-commit $clean" "$CALLS"
  grep -q '^publish alpha$' "$CALLS"
  echo 'publish check CI smoke tests passed'
  return
fi
: > "$CALLS"
rc=0
FAIL_STATUS=2 "$executor/og-merge.sh" 124 > "$tmp/retry.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
reject_match '^rework ' "$CALLS"
: > "$CALLS"
rc=0
HELD=true "$executor/og-merge.sh" 125 > "$tmp/held.log" 2>&1 || rc=$?
[ "$rc" = 1 ]
reject_match '^rework ' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"
: > "$CALLS"
rc=0
CURRENT_HEAD="$clean" "$executor/og-merge.sh" 126 > "$tmp/merge-stale.log" 2>&1 || rc=$?
[ "$rc" = 5 ]
reject_match '^rework ' "$CALLS"
: > "$CALLS"
rc=0
PR_STATE=CLOSED "$executor/og-merge.sh" 130 > "$tmp/merge-closed.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
reject_match '^rework ' "$CALLS"
: > "$CALLS"
rc=0
DRIFT_MAIN="$clean" "$executor/og-merge.sh" 131 > "$tmp/refusal-drift.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
reject_match '^rework ' "$CALLS"
: > "$CALLS"
rc=0
REWORK_STATUS=1 "$executor/og-merge.sh" 127 > "$tmp/merge-rework-fail.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
export TESTED_HEAD="$visibility_head"
export FAKE_SELECTION=alpha
: > "$CALLS"
rc=0
"$executor/og-merge.sh" 133 > "$tmp/recheck-changed.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
grep -q 'release check changed; rerun CI' "$tmp/recheck-changed.log"
reject_match '^gh pr merge ' "$CALLS"
reject_match '^rework ' "$CALLS"
: > "$CALLS"
saved_main=$(git --git-dir "$tmp/remote.git" rev-parse refs/heads/main)
git --git-dir "$tmp/remote.git" update-ref refs/heads/main "$gamma_main"
rc=0
TESTED_HEAD="$shared_head" FAKE_SELECTION=$'alpha\nbeta' FAKE_CI_OK=1 "$executor/og-merge.sh" 134 > "$tmp/single-selection-change.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
grep -q 'affected games changed; rerun CI' "$tmp/single-selection-change.log"
reject_match '^gh pr merge ' "$CALLS"
git --git-dir "$tmp/remote.git" update-ref refs/heads/main "$saved_main"
: > "$CALLS"
rc=0
FAKE_CI_OK=1 VISIBILITY=public "$executor/og-merge.sh" 128 > "$tmp/single-final-check.log" 2>&1 || rc=$?
[ "$rc" = 1 ]
grep -Fq 'source maps leak source on public repositories' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"
: > "$CALLS"
rc=0
FAKE_CI_OK=1 DRIFT_MAIN="$token" "$executor/og-merge.sh" 129 > "$tmp/single-drift.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
grep -q 'main changed during release check; retry' "$tmp/single-drift.log"
reject_match '^gh pr merge ' "$CALLS"
: > "$CALLS"
FAKE_CI_OK=1 FAKE_MERGE_SUCCESS=1 FAKE_MERGE_HEAD="$visibility_head" "$executor/og-merge.sh" 132 > "$tmp/single-success.log" 2>&1
grep -q '^gh pr merge 132 ' "$CALLS"
grep -q '^publish alpha$' "$CALLS"
echo 'publish check merge-path tests passed'

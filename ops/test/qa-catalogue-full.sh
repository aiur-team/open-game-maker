#!/usr/bin/env bash
# The weekly full catalogue audit runs every asset (--full) and reports a failure to the attention file.
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
printf '%s\n' '#!/usr/bin/env bash' 'printf "%s\n" "$*" >> "$CALLS"' 'printf "audit output\n"' \
  'exit "${CATALOGUE_RC:-0}"' > "$scratch/gm"
chmod +x "$scratch/gm"
export OGM_QA_ROOT=$scratch/state OGM_QA_GM=$scratch/gm OGM_QA_SESSION_CMD=/bin/true CALLS=$scratch/calls
export OGM_QA_ATTENTION=$scratch/attention
"$repo/ops/bin/ogm-qa-catalogue-full" --repo "$repo"
assert_eq 'qa catalogue-check --full' "$(< "$scratch/calls")" 'the weekly run audits every asset'
[[ ! -e $scratch/attention ]] || fail 'a passing weekly run writes no attention line'
set +e
CATALOGUE_RC=1 "$repo/ops/bin/ogm-qa-catalogue-full" --repo "$repo"
rc=$?
set -e
assert_eq 1 "$rc" 'a failing weekly run keeps its exit code'
assert_grep 'weekly full catalogue check failed or needs retry (exit 1)' "$scratch/attention"
assert_eq 2 "$(grep -c 'audit output' "$OGM_QA_ROOT"/catalogue/full-*.log)" 'both runs append to the weekly log'
: > "$scratch/calls"
set +e
CATALOGUE_RC=3 "$repo/ops/bin/ogm-qa-catalogue-full" --repo "$repo"
rc=$?
set -e
assert_eq 3 "$rc" 'an audit that never reaches a verdict reports its last exit code'
assert_eq 3 "$(wc -l < "$scratch/calls")" 'an audit without a verdict is tried 3 times'
assert_grep 'weekly full catalogue check failed or needs retry (exit 3)' "$scratch/attention"
printf 'ok qa-catalogue-full\n'

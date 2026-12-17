#!/usr/bin/env bash
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd -- "$test_dir/../.." && pwd)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export SHIP_LOG=$scratch/ship.log
export SHIP_TEST_MERGES=$scratch/merges.log

cat > "$scratch/gh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

sha() { printf '%040d' "$1"; }
ref() {
  if [[ $1 == 17 ]]; then printf 'executor/core-batch/test'; else printf 'aiur/%s' "$1"; fi
}

pull_record() {
  local pr=$1 body='' base=1 base_ref=main
  case $pr in
    11) body=$'## Host steps\n\n- [ ] Add the shared signing key.' ;;
    12) body=$'## Host steps\n\n- [x] Add the shared signing key.' ;;
    13) body=$'## Local tests\n\n- Post-deploy check: Launch an existing game.' ;;
    14) return 1 ;;
    15) body=$'## Host steps\n\nAdd the shared signing key.' ;;
    18) body=$'```example`heading\n## Host steps\n\n- [ ] Add the shared signing key.' ;;
    21) base=2 ;;
    23|24) base_ref=aiur/12; base=12 ;;
  esac
  jq -cn --argjson pr "$pr" --arg sha "$(sha "$pr")" --arg ref "$(ref "$pr")" --arg base "$(sha "$base")" \
    --arg base_ref "$base_ref" --arg body "$body" \
    '{number:$pr,state:"open",draft:false,head:{sha:$sha,ref:$ref,repo:{full_name:"its-everdred/open-game-maker"}},base:{sha:$base,ref:$base_ref},labels:[],body:$body}'
}

case "$1 $2" in
  'pr list')
    # PR 23 already targets a parent branch. PR 24 changes base after listing.
    for pr in {11..24}; do
      if [[ $pr == 23 && $* == *'--base main'* ]]; then continue; fi
      printf '{"number":%s,"headRefOid":"%s","headRefName":"%s","isDraft":false,"mergeable":"MERGEABLE","labels":[]}\n' "$pr" "$(sha "$pr")" "$(ref "$pr")"
    done | jq -s .
    ;;
  'pr merge')
    [[ $* == *"--match-head-commit $(sha "$3")"* ]] || exit 1
    printf '%s\n' "$3" >> "$SHIP_TEST_MERGES"
    ;;
  'api --paginate')
    [[ $* == *'pulls?state=open&per_page=100'* ]] || exit 1
    for pr in 12 13 15 16 17 18 19 20 21 22 23 24; do pull_record "$pr"; done | jq -cs .
    pull_record 11 | jq -cs .
    ;;
  *)
    case "${2#repos/its-everdred/open-game-maker/}" in
      issues/16) printf '%s\n' '{"labels":[{"name":"pc:queued"}]}' ;;
      issues/*) printf '%s\n' '{"labels":[]}' ;;
      commits/*) printf '%s\n' '{"check_runs":[{"conclusion":"success"}]}' ;;
      pulls/*) pull_record "${2##*/}" ;;
      compare/*)
        case "${2%%\?*}" in
          *"$(sha 11)...$(sha 19)"|*"$(sha 11)...$(sha 21)"|*"$(sha 11)...$(sha 2)") common=$(sha 11) ;;
          *"$(sha 11)...$(sha 22)") exit 1 ;;
          *) common=$(sha 1) ;;
        esac
        [[ $3 == --jq && $4 == .merge_base_commit.sha ]] || exit 1
        printf '%s\n' "$common"
        ;;
      *) exit 1 ;;
    esac
    ;;
esac
EOF
chmod +x "$scratch/gh"

PATH="$scratch:$PATH" bash "$repo/executor/ship-on-green.sh"
assert_eq $'12\n13\n20\n21' "$(cat "$SHIP_TEST_MERGES")" 'hold pending host steps and skip green PRs targeting another branch'
assert_grep 'held #11: pending Host steps' "$SHIP_LOG"
assert_grep 'deferred #14: could not verify eligibility' "$SHIP_LOG"
assert_grep 'held #15: pending Host steps' "$SHIP_LOG"
assert_grep 'held #18: pending Host steps' "$SHIP_LOG"
assert_grep 'held #19: carries #11 with pending Host steps' "$SHIP_LOG"
assert_grep 'deferred #22: could not verify eligibility' "$SHIP_LOG"
printf 'ok ship-on-green\n'

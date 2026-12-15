#!/usr/bin/env bash
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd -- "$test_dir/../.." && pwd)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export SHIP_LOG=$scratch/ship.log
export SHIP_TEST_MERGES=$scratch/merges.log
export SHIP_TEST_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa

cat > "$scratch/gh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
case "$1 $2" in
  'pr list')
    for pr in 11 12 13 14 15 16 17 18; do
      ref=aiur/$pr
      if [[ $pr == 17 ]]; then ref=executor/core-batch/test; fi
      printf '{"number":%s,"headRefOid":"%s","headRefName":"%s","isDraft":false,"mergeable":"MERGEABLE","labels":[]}\n' "$pr" "$SHIP_TEST_SHA" "$ref"
    done | jq -s .
    ;;
  'pr merge')
    [[ $* == *"--match-head-commit $SHIP_TEST_SHA"* ]] || exit 1
    printf '%s\n' "$3" >> "$SHIP_TEST_MERGES"
    ;;
  *)
    case "${2#repos/its-everdred/open-game-maker/}" in
      issues/16) printf '%s\n' '{"labels":[{"name":"pc:queued"}]}' ;;
      issues/*) printf '%s\n' '{"labels":[]}' ;;
      commits/*) printf '%s\n' '{"check_runs":[{"conclusion":"success"}]}' ;;
      pulls/11) body=$'## Host steps\n\n- [ ] Add the shared signing key.' ;;
      pulls/12) body=$'## Host steps\n\n- [x] Add the shared signing key.' ;;
      pulls/13) body=$'## Local tests\n\n- Post-deploy check: Launch an existing game.' ;;
      pulls/14) exit 1 ;;
      pulls/15) body=$'## Host steps\n\nAdd the shared signing key.' ;;
      pulls/17) body='Synthetic batch' ;;
      pulls/18) body=$'```example`heading\n## Host steps\n\n- [ ] Add the shared signing key.' ;;
      *) exit 1 ;;
    esac
    if [[ ${2#repos/its-everdred/open-game-maker/} == pulls/* ]]; then
      jq -n --arg sha "$SHIP_TEST_SHA" --arg body "$body" \
        '{state:"open",draft:false,head:{sha:$sha},labels:[],body:$body}'
    fi
    ;;
esac
EOF
chmod +x "$scratch/gh"

PATH="$scratch:$PATH" bash "$repo/executor/ship-on-green.sh"
assert_eq $'12\n13' "$(cat "$SHIP_TEST_MERGES")" 'only complete and undeclared host steps may merge'
assert_grep 'held #11: pending Host steps' "$SHIP_LOG"
assert_grep 'deferred #14: could not verify eligibility' "$SHIP_LOG"
assert_grep 'held #15: pending Host steps' "$SHIP_LOG"
assert_grep 'held #18: pending Host steps' "$SHIP_LOG"
printf 'ok ship-on-green\n'

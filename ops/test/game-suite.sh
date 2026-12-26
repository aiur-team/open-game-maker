#!/usr/bin/env bash
# ops/bin/ogm-game-suite prints exit=<n> <sha> last: 0 passed, 1 the tests failed, 2 could not run them (#4207).
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/bin" "$scratch/games/games/demo" "$scratch/games/games/other"
printf '#!/usr/bin/env bash\n[[ $1 == install ]] && exit 0\nsleep "${FAKE_SLEEP:-0}"\nexit "${FAKE_TEST:-0}"\n' > "$scratch/bin/pnpm"
chmod +x "$scratch/bin/pnpm"
games=$scratch/games
printf 'lock\n' > "$games/pnpm-lock.yaml"
printf '{}\n' | tee "$games/games/demo/package.json" > "$games/games/other/package.json"
git -C "$games" init -q
git -C "$games" add -A
git -C "$games" -c user.name=t -c user.email=t@example.test commit -qm game
sha=$(git -C "$games" rev-parse HEAD)

suite() {
  local status=0
  PATH="$scratch/bin:$PATH" OGM_SUITE_REPO=$games "$repo/ops/bin/ogm-game-suite" "$@" > "$scratch/out" || status=$?
  printf '%s %s\n' "$status" "$(tail -n 1 "$scratch/out")"
}

[[ $(suite "$sha" games/demo) == "0 exit=0 $sha" ]]
[[ $(FAKE_TEST=1 suite "$sha" games/demo) == "1 exit=1 $sha" ]]
[[ $(FAKE_TEST=137 suite "$sha" games/demo) == "2 exit=2 $sha" ]]
[[ $(suite "$sha" -games/demo) == "2 exit=2 $sha" ]]
[[ $(FAKE_SLEEP=5 OGM_SUITE_TIMEOUT=1s suite "$sha" games/demo) == "2 exit=2 $sha" ]]
[[ $(suite "$sha" games/missing) == "2 exit=2 $sha" ]]
[[ $(suite "$sha" games/../demo) == "2 exit=2 $sha" ]]
[[ $(suite "${sha:0:12}" games/demo) == "2 exit=2 ${sha:0:12}" ]]
printf 'game-suite: ok\n'

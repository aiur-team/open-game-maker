#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
selector="$root/.github/scripts/game-contract-changes.sh"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/ogm-game-contract-changes-test.XXXXXX")
trap 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$scratch"' EXIT
cd "$scratch"

git init -q --template=
git config user.name 'Game Contract Changes Test'
git config user.email game-contract-changes@example.invalid

classify() {
  local expected=$1 base=$2 head=$3 code=0 output
  output=$(bash "$selector" "$base" "$head" 2>&1) || code=$?
  if [[ $expected == error && $code -le 1 || $expected != error && $expected != "$code" ]]; then
    printf '%s\nexpected selector exit %s for %s..%s, got %s\n' "$output" "$expected" "$base" "$head" "$code" >&2
    return 1
  fi
}

commit_fixture() {
  git add .
  git commit -qm "$1"
  git rev-parse HEAD
}

mkdir -p packages/{contracts/src,host,sdk} apps/web docs .github/{scripts,workflows}
printf 'export type Pad = string;\n' > packages/contracts/src/pad.ts
printf 'export type Map = string;\n' > packages/contracts/src/map.ts
base=$(commit_fixture 'seed package sources')
printf '# SDK docs\n' > packages/sdk/README.md
printf '# Guide\n' > docs/guide.md
docs=$(commit_fixture 'add documentation')
classify 1 "$base" "$docs"
printf 'export const label = "Play";\n' > apps/web/label.ts
app=$(commit_fixture 'change app')
classify 1 "$docs" "$app"
printf 'export type Pad = number;\n' > packages/contracts/src/pad.ts
package=$(commit_fixture 'change contract')
classify 0 "$app" "$package"
git mv packages/contracts/src/pad.ts apps/web/pad.ts
renamed=$(commit_fixture 'move contract out of package')
classify 0 "$package" "$renamed"
git rm -q packages/contracts/src/map.ts
deleted=$(commit_fixture 'remove contract')
classify 0 "$renamed" "$deleted"
printf '{"compilerOptions":{"strict":true}}\n' > packages/host/tsconfig.json
config=$(commit_fixture 'change host configuration')
classify 0 "$deleted" "$config"
printf 'exit 0\n' > .github/scripts/game-typecheck.sh
checker=$(commit_fixture 'change typecheck runner')
classify 0 "$config" "$checker"
printf 'name: ci\n' > .github/workflows/ci.yml
workflow=$(commit_fixture 'change workflow')
classify 0 "$checker" "$workflow"
mkdir -p services/commit/src/boundary packages/gm-cli/src packages/gm-cli/test
printf 'export const rule = {};\n' > services/commit/src/boundary/rule.ts
hosted=$(commit_fixture 'change hosted privacy gate')
classify 0 "$workflow" "$hosted"
printf 'export const check = {};\n' > packages/gm-cli/src/publish-check.ts
cli=$(commit_fixture 'change CLI privacy gate')
classify 0 "$hosted" "$cli"
printf 'export const source = {};\n' > packages/gm-cli/src/publish-source-check.ts
helper=$(commit_fixture 'change CLI publish helper')
classify 0 "$cli" "$helper"
printf 'export {};\n' > packages/gm-cli/test/publish-open-games.test.ts
matrix=$(commit_fixture 'change publish privacy matrix')
classify 0 "$helper" "$matrix"
classify error refs/heads/missing "$matrix"

echo 'game contract changes fixtures passed'

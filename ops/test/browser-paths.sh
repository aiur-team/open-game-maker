#!/usr/bin/env bash
# The browser CI path filter (#2220) must cover every package with browser tests and its workspace dependencies, so a
# PR that changes only one of them runs its browser suite instead of merging untested.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
paths=$(node "$root/.github/scripts/browser-suites.mjs" paths "$root")
fail=0
expect() { grep -qxF "$1" <<< "$paths" || { echo "missing browser path: $1" >&2; fail=1; }; }
refuse() { ! grep -qxF "$1" <<< "$paths" || { echo "unexpected browser path: $1" >&2; fail=1; }; }
# Every workspace package that declares test:browser.
while IFS= read -r manifest; do
  expect "$(dirname "${manifest#"$root"/}")/"
done < <(grep -lF '"test:browser"' "$root"/{apps,packages,packages/pack-adapters,services,skills,templates,tools,games/samplers}/*/package.json 2>/dev/null)
expect packages/host/
expect packages/gm-cli/
expect packages/iframe-bridge/ # @gm/host depends on it
expect services/api/ # the web system tests start the API from source
expect scripts/test/ # shared setup for the API and gm-cli browser test suites
expect pnpm-lock.yaml
expect .github/workflows/
refuse packages/handheld-runtime/ # no browser tests, and no browser suite depends on it
# Each shard runs only for changes that can affect its suite (#3027); shared inputs run every shard.
shards="$root/.github/browser-shards.json"
selects() { # selects <changed file> <expected shard names, comma separated>
  local got
  got=$(printf '%s\n' "$1" | node "$root/.github/scripts/browser-suites.mjs" matrix "$shards" "$root" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).include.map(x=>x.shard).join(",")))')
  [[ "$got" == "$2" ]] || { echo "$1 selected [$got], expected [$2]" >&2; fail=1; }
}
all='web 1/4,web 2/4,web 3/4,web 4/4,gm-cli 1/4,gm-cli 2/4,gm-cli 3/4,gm-cli 4/4,gm-verify 1/3,gm-verify 2/3,gm-verify 3/3,packages'
selects apps/web/src/main.tsx 'web 1/4,web 2/4,web 3/4,web 4/4'
selects packages/gm-cli/src/index.ts 'gm-cli 1/4,gm-cli 2/4,gm-cli 3/4,gm-cli 4/4,gm-verify 1/3,gm-verify 2/3,gm-verify 3/3,packages'
selects packages/sdk/src/index.ts "$all"
selects pnpm-lock.yaml "$all"
selects third_party/pixelfx/README.md "$all"
selects .github/workflows/ci.yml "$all"
selects docs/README.md ''
selects packages/handheld-runtime/CMakeLists.txt ''
exit $fail

#!/usr/bin/env bash
# Run in disposable checkouts. The bump installs and builds the candidate core.
set -euo pipefail
shopt -s nullglob

if [[ $# != 2 ]]; then
  echo 'usage: game-typecheck.sh <fresh core checkout> <disposable open-games checkout>' >&2
  exit 2
fi
core=$(cd -- "$1" && pwd -P)
cd -- "$2"
manifests=(games/*/package.json)
if [[ ${#manifests[@]} == 0 ]]; then
  echo 'Open-Games typecheck found no game package manifests' >&2
  exit 1
fi
games=()
for manifest in "${manifests[@]}"; do
  game=${manifest#games/}
  game=${game%/package.json}
  if [[ ! $game =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
    echo 'Open-Games typecheck found an invalid game slug' >&2
    exit 1
  fi
  games+=("$game")
done

logs=$(mktemp -d "${TMPDIR:-/tmp}/game-typecheck.XXXXXX")
cleanup() {
  local status=$?
  if [[ $status == 0 || ${GITHUB_ACTIONS:-} == true ]]; then
    rm -rf -- "$logs"
  else
    printf 'Private logs: %s\n' "$logs" >&2
  fi
}
trap cleanup EXIT

if ! sha=$(git -C "$core" rev-parse --verify HEAD 2> "$logs/core.log"); then
  echo 'Open-Games typecheck setup failed while resolving the candidate core commit' >&2
  exit 1
fi
if ! CI=false bash scripts/bump-core.sh --vendor-only "$core" > "$logs/bump.log" 2>&1; then
  echo 'Open-Games typecheck setup failed while vendoring the candidate core' >&2
  exit 1
fi
# Vendoring normally builds the CLI, but reuses a vendor set if the checkout already has one.
if [[ ! -d "$core/node_modules" || ! -f "$core/packages/gm-cli/dist/index.js" ]]; then
  if ! pnpm --dir "$core" install --frozen-lockfile ||
    ! pnpm --dir "$core" --filter '@ogm/gm-cli...' --if-present run build; then
    echo 'Open-Games publish privacy setup failed while building the candidate CLI' >&2
    exit 1
  fi
fi

result=0
# The suite reports redacted findings for the committed tree on both publish paths.
if ! OGM_OPEN_GAMES_CHECKOUT="$PWD" pnpm --dir "$core" --filter @ogm/gm-cli exec vitest run --reporter=default test/publish-open-games.test.ts; then
  result=1
fi

# Pin every game to the candidate before installing the rewritten lockfile frozen.
for game in "${games[@]}"; do
  if ! CI=false bash scripts/core-use.sh "$game" "$sha" > "$logs/pin-$game.log" 2>&1; then
    printf '%s: typecheck setup failed while pinning the candidate core\n' "$game" >&2
    # pnpm can indent its errors with a thin space (U+2009). Match diagnostic lines at the start.
    grep -m 10 -E '^[[:space:] ]*ERR_PNPM_[A-Z0-9_]+([[:space:] ]|$)|^Error:' -- "$logs/pin-$game.log" >&2 || true
    exit 1
  fi
done
if ! pnpm install --frozen-lockfile > "$logs/install.log" 2>&1; then
  echo 'Open-Games typecheck setup failed during the frozen dependency install' >&2
  exit 1
fi

report_diagnostics() {
  local game=$1 line
  local at_file='^([a-zA-Z0-9_.@/+ -]+)\(([0-9]+),([0-9]+)\): error (TS[0-9]+):'
  local compiler='^error (TS[0-9]+):'
  # Public CI logs receive diagnostic locations and codes from the private checkout.
  while IFS= read -r line; do
    if [[ $line =~ $at_file ]]; then
      printf '%s: %s(%s,%s) %s\n' "$game" "${BASH_REMATCH[@]:1}" >&2
    elif [[ $line =~ $compiler ]]; then
      printf '%s: %s\n' "$game" "${BASH_REMATCH[1]}" >&2
    fi
  done
}

for game in "${games[@]}"; do
  log="$logs/$game.log"
  if pnpm --dir "games/$game" run typecheck --pretty false > "$log" 2>&1; then
    printf '%s: typecheck passed\n' "$game"
  else
    printf '%s: typecheck failed\n' "$game" >&2
    report_diagnostics "$game" < "$log"
    result=1
  fi
done
exit "$result"

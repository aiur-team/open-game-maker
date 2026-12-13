#!/usr/bin/env bash
# Run the JS package gates on the batch worktree. The hosted required check
# remains responsible for browser, ops, and non-JS gates.
set -euo pipefail

defer() {
  printf 'core batch CI could not run: %s\n' "$*" >&2
  exit 2
}

[[ $# == 2 && $2 =~ ^[0-9a-f]{40}$ ]] || defer 'usage: core-batch-ci.sh <tree> <base-sha>'
base=$2
cd -- "$1" || defer 'cannot enter the batch worktree'
[[ $(git rev-parse --show-toplevel) == "$(pwd -P)" ]] || defer 'expected the batch worktree root'
head=$(git rev-parse --verify HEAD) || defer 'cannot resolve the worktree HEAD'
git merge-base --is-ancestor "$base" "$head" || defer 'base is not an ancestor of the batch'
status=$(git status --porcelain) || defer 'cannot inspect worktree status'
[[ -z $status ]] || defer 'batch worktree is dirty'

tmp=$(mktemp -d "${TMPDIR:-/tmp}/core-batch-ci.XXXXXX") || defer 'cannot create scratch logs'
trap 'rm -rf -- "$tmp"' EXIT

scope=none
if [[ $head == "$base" ]]; then
  # A baseline run checks whether the main snapshot itself can pass.
  scope=full
else
  git diff --name-only --no-renames -z "$base" "$head" > "$tmp/paths" || defer 'cannot select affected files'
  while IFS= read -r -d '' path; do
    case "$path" in
      README.md|docs/*.md|services/voice-host/*) continue ;;
    esac
    if [[ $path =~ ^((apps|packages|services|skills|templates|tools)/[^/]+|packages/pack-adapters/[^/]+|games/samplers/[^/]+)/ ]] &&
      [[ -f "${BASH_REMATCH[1]}/package.json" ]]; then
      scope=affected
    else
      # Root configuration, deleted packages, and unmapped files may affect any package.
      scope=full
      break
    fi
  done < "$tmp/paths"
fi

printf 'core batch CI scope: %s (base=%s head=%s)\n' "$scope" "$base" "$head"
[[ $scope != none ]] || exit 0
command -v pnpm >/dev/null || defer 'pnpm is unavailable'
export CI=true
install=(install --frozen-lockfile)
if [[ ${CORE_BATCH_OFFLINE:-0} == 1 ]]; then
  [[ -n ${CORE_BATCH_PNPM_STORE:-} ]] || defer 'offline pnpm store is not configured'
  install+=(--offline --store-dir "$CORE_BATCH_PNPM_STORE" --config.side-effects-cache-readonly=true)
fi
if ! pnpm "${install[@]}" 2>&1 | tee "$tmp/install.log"; then
  if grep -Eq 'ERR_PNPM_(OUTDATED_LOCKFILE|LOCKFILE_CONFIG_MISMATCH|NO_LOCKFILE|BROKEN_LOCKFILE)' "$tmp/install.log"; then
    printf 'core batch CI gate failed: install\n' >&2
    exit 1
  fi
  if [[ ${CORE_BATCH_OFFLINE:-0} == 1 ]] && grep -Eq 'ERR_PNPM_(NO_OFFLINE_TARBALL|OFFLINE_META_FAIL)' "$tmp/install.log"; then
    printf 'core batch CI: pinned dependency unavailable offline\n' >&2
    exit 3
  fi
  defer 'frozen pnpm install failed'
fi

run_gate() {
  local gate=$1 selector=$2
  local -a result filters=(--filter '!ogm' --filter '!@ogm/voice-host')
  [[ $scope != affected ]] || filters+=(--filter "$selector")
  printf 'core batch CI gate: %s\n' "$gate"
  if pnpm "${filters[@]}" --fail-if-no-match -r --if-present run "$gate" 2>&1 | tee "$tmp/gate.log"; then
    return 0
  else
    result=("${PIPESTATUS[@]}")
  fi

  if [[ ${result[0]} != 1 || ${result[1]} != 0 ]] ||
    grep -Eq 'No projects matched|ERR_PNPM_(NO_IMPORTER_MANIFEST_FOUND|FETCH_|REGISTRIES_MISMATCH)|(^|[[:space:]])(SIGKILL|SIGTERM|ECONNRESET|EAI_AGAIN|ENOSPC)([[:space:][:punct:]]|$)|^(Killed|Terminated)([[:space:]]|$)' "$tmp/gate.log"; then
    defer "$gate was interrupted or could not start (pnpm exit ${result[0]})"
  fi
  printf 'core batch CI gate failed: %s\n' "$gate" >&2
  exit 1
}

# Build dependencies too so workspace imports resolve in a clean checkout.
run_gate build "...[$base]..."
for gate in lint typecheck test; do
  run_gate "$gate" "...[$base]"
done

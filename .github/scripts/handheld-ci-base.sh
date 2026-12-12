#!/usr/bin/env bash
set -euo pipefail

checked_base=$1
push_before=$2
lookup_failed=$3
budget_path=packages/handheld-runtime/perf/budgets.json

if [[ "$lookup_failed" == true ]]; then
  echo 'Cannot select a checked handheld performance base because the main CI lookup failed. Rerun all jobs to retry.' >&2
  exit 1
fi

if [[ -n "$checked_base" ]] && git cat-file -e "$checked_base:$budget_path" 2>/dev/null; then
  printf '%s\n' "$checked_base"
  exit 0
fi

# With no checked ancestor for this gate, cover changes made when it was introduced too.
head=$(git rev-parse HEAD)
bootstrap=$(git log --no-patch --first-parent --diff-merges=first-parent --diff-filter=A -1 --format=%H "$head" -- "$budget_path")
if [[ -z "$bootstrap" ]]; then
  echo 'Cannot find the handheld performance gate in main history.' >&2
  exit 1
elif [[ "$bootstrap" == "$head" ]]; then
  printf '%s\n' "$push_before"
elif git cat-file -e "$bootstrap^:packages/handheld-runtime/CMakeLists.txt" 2>/dev/null; then
  git rev-parse "$bootstrap^"
else
  printf '%s\n' "$bootstrap"
fi

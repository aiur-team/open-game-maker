#!/usr/bin/env bash
set -euo pipefail

head=$1
if ! successful_heads=$(timeout --kill-after=5s 30s gh api --paginate --jq '.workflow_runs[].head_sha' \
  "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=100"); then
  echo "Could not list successful main CI runs for $head. Running full voice and UI history checks." >&2
  exit 1
fi

# API order follows run creation. Use Git history to find the nearest checked main tip and exclude this run's SHA.
ancestors=$(git rev-list --first-parent --skip=1 "$head")
if ! base=$(grep -m 1 -Fx -f <(printf '%s\n' "$successful_heads") <<< "$ancestors"); then
  echo "No successful main CI run found before $head. Running full voice and UI history checks." >&2
  exit 0
fi

printf '%s\n' "$base"

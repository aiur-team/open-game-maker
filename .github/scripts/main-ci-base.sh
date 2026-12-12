#!/usr/bin/env bash
set -euo pipefail

head=$1
successful_heads=$(gh api --paginate --jq '.workflow_runs[].head_sha' \
  "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=100")

# API order follows run creation. Use Git history to find the nearest checked main tip and exclude this run's SHA.
ancestors=$(git rev-list --first-parent "$head^1")
if ! base=$(grep -m 1 -Fx -f <(printf '%s\n' "$successful_heads") <<< "$ancestors"); then
  echo "No successful main CI run found in the history before $head" >&2
  exit 1
fi

printf '%s\n' "$base"

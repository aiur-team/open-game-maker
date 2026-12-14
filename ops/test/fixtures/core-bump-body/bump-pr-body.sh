#!/usr/bin/env bash
# Print the core-bump PR body from bump-core.sh output: which games moved to the new core and which kept their pins (og#1393).
# Usage: bump-pr-body.sh <bump-core output file> <core sha> <open-games worktree>
set -uo pipefail
out=$1 core=$2 wt=$3
moved=$(grep -P '^moved\t(?!\.$)' "$out" | cut -f2 | paste -sd, - | sed 's/,/, /g')
kept=$(grep -P '^kept\t(?!\.$)' "$out" | cut -f2 | paste -sd, - | sed 's/,/, /g')
root_pin=$(grep -o 'vendor/core/[0-9a-f]\{12\}' "$wt/package.json" | head -1 | cut -d/ -f3)
echo "Automatic core bump to open-game-maker ${core:0:9}."
echo
echo "- Moved to ${core:0:12}: ${moved:-none}"
echo "- Kept on their own pins: ${kept:-none}"
if grep -qP '^kept\t\.$' "$out"; then
  echo "- Root gm CLI: kept on ${root_pin:-?} (its closure did not change), so only the moved games are tested and published."
else
  echo "- Root gm CLI: moved to ${root_pin:-${core:0:12}} (it builds every game, so every game is tested and published)."
fi

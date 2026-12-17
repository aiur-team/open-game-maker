#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/affected-games.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
git -C "$tmp" init -q
git -C "$tmp" config user.name test
git -C "$tmp" config user.email test@example.invalid
mkdir -p "$tmp/games/alpha" "$tmp/games/beta" "$tmp/vendor/core/old"
printf '{}\n' > "$tmp/package.json"
printf '{}\n' > "$tmp/games/alpha/package.json"
printf '{}\n' > "$tmp/games/beta/package.json"
printf 'overrides:\n  old: old\n' > "$tmp/pnpm-workspace.yaml"
printf 'overrides:\n  old: old\nimporters:\n  .: {}\n  games/alpha:\n    dependencies:\n      core: old\n  games/beta:\n    dependencies:\n      core: old\npackages:\n  old: {}\nsnapshots:\n  old: {}\n' > "$tmp/pnpm-lock.yaml"
touch "$tmp/vendor/core/old/a" "$tmp/tsconfig.base.json"
git -C "$tmp" add .
git -C "$tmp" commit -qm base
base=$(git -C "$tmp" rev-parse HEAD)
select_games() { NODE_PATH="$root/packages/gm-cli/node_modules" node "$root/ops/patches/og-affected-games.ts" "$tmp" "$base" HEAD; }
assert_selection() { local actual; actual=$(select_games); [[ "$actual" == "$1" ]] || { printf 'unexpected selection: %s\n' "$actual" >&2; return 1; }; }
mkdir -p "$tmp/vendor/core/new"
touch "$tmp/vendor/core/new/a"
printf 'overrides:\n  old: old\n  new: new\n' > "$tmp/pnpm-workspace.yaml"
printf 'overrides:\n  old: old\n  new: new\nimporters:\n  .: {}\n  games/alpha:\n    dependencies:\n      core: new\n  games/beta:\n    dependencies:\n      core: old\npackages:\n  old: {}\n  new: {}\nsnapshots:\n  old: {}\n  new: {}\n' > "$tmp/pnpm-lock.yaml"
git -C "$tmp" add .
git -C "$tmp" commit -qm pin
assert_selection $'0\nalpha'
printf 'changed\n' > "$tmp/tsconfig.base.json"
git -C "$tmp" add .
git -C "$tmp" commit -qm shared
assert_selection $'1\nalpha\nbeta'
git -C "$tmp" switch -q -c docs "$base"
printf 'docs\n' > "$tmp/README.md"
git -C "$tmp" add .
git -C "$tmp" commit -qm docs
assert_selection 0
mkdir -p "$tmp/docs/alpha"
printf '[]\n' > "$tmp/docs/alpha/decisions.json"
git -C "$tmp" add .
git -C "$tmp" commit -qm 'record game approval'
assert_selection $'0\nalpha'
printf 'overrides:\n  old: changed\n' > "$tmp/pnpm-workspace.yaml"
git -C "$tmp" add .
git -C "$tmp" commit -qm override
assert_selection $'1\nalpha\nbeta'
# Lockfile changes outside additions and importers remain shared.
git -C "$tmp" switch -q -c lock-change "$base"
printf 'overrides:\n  old: old\nimporters:\n  .: {}\n  games/alpha:\n    dependencies:\n      core: old\n  games/beta:\n    dependencies:\n      core: old\npackages: {}\nsnapshots:\n  old: {}\n' > "$tmp/pnpm-lock.yaml"
git -C "$tmp" add .
git -C "$tmp" commit -qm 'remove package'
assert_selection $'1\nalpha\nbeta'
# Changes to a game's own files select it even without a lockfile change.
git -C "$tmp" switch -q -c own-files "$base"
printf 'changed\n' > "$tmp/games/beta/level.txt"
git -C "$tmp" add .
git -C "$tmp" commit -qm 'change game'
assert_selection $'0\nbeta'
# Root package metadata does not affect game builds, while scripts do.
git -C "$tmp" switch -q -c root-metadata "$base"
printf '{"description":"updated"}\n' > "$tmp/package.json"
git -C "$tmp" add .
git -C "$tmp" commit -qm metadata
assert_selection 0
printf '{"scripts":{"build":"changed"}}\n' > "$tmp/package.json"
git -C "$tmp" add .
git -C "$tmp" commit -qm scripts
assert_selection $'1\nalpha\nbeta'
echo 'affected games fixtures passed'

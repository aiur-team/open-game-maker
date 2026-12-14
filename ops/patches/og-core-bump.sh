#!/usr/bin/env bash
# Install beside auto-update.sh in the Executor directory. Run from the open-games bump checkout.
# Usage: og-core-bump.sh <40-character core sha> [game...]
# With games, moves only those games to the core. Without, moves every game whose core closure changed,
# except the games listed in held-games.txt beside this script (one slug per line, # comments).
# Prints one "moved<TAB>game" or "kept<TAB>game" line per game, as bump-core.sh does.
set -euo pipefail
E=$(cd "$(dirname "$0")" && pwd)
core=${1:-}
[[ "$core" =~ ^[0-9a-f]{40}$ ]] || { echo "usage: og-core-bump.sh <40-character core sha> [game...]" >&2; exit 2; }
shift
for s in bump-core.sh core-use.sh core-affected.mjs; do
  [ -e "scripts/$s" ] || { echo "open-games has no scripts/$s" >&2; exit 1; }
done
all=$(for m in games/*/package.json; do m=${m#games/}; printf '%s\n' "${m%/package.json}"; done)
for g in "$@"; do
  printf '%s\n' "$all" | grep -qxF -- "$g" || { echo "no game named $g" >&2; exit 1; }
done
if [ $# -gt 0 ]; then
  selection=$(printf '%s\n' "$all" | while read -r g; do
    if printf '%s\n' "$@" | grep -qxF -- "$g"; then printf 'moved\t%s\n' "$g"; else printf 'kept\t%s\n' "$g"; fi
  done)
else
  held=$(sed 's/#.*//; s/[[:space:]]//g; /^$/d' "$E/held-games.txt" 2>/dev/null || :)
  selection=$(node scripts/core-affected.mjs "${STACK:?STACK is the core checkout}" "$core" "$PWD" | while IFS=$'\t' read -r action g; do
    if [ "$action" = moved ] && printf '%s\n' "$held" | grep -qxF -- "$g"; then action=kept; fi
    printf '%s\t%s\n' "$action" "$g"
  done)
fi
# Each game builds with its own gm, so the root CLI stays where it is.
printf '%s\nkept\t.\n' "$selection"
backup=$(mktemp -d "${TMPDIR:-/tmp}/og-core-bump.XXXXXX")
tar -cf "$backup/files.tar" pnpm-workspace.yaml pnpm-lock.yaml vendor/core.json games/*/package.json
trap 'rm -rf "$backup"' EXIT
trap 'tar -xf "$backup/files.tar"' ERR
./scripts/bump-core.sh --vendor-only "$core"
while IFS=$'\t' read -r action g; do
  if [ "$action" = moved ]; then ./scripts/core-use.sh "$g" "$core" < /dev/null; fi
done <<< "$selection"
# vendor/core.json records the last vendored core, as bump-core.sh writes it.
node -e 'const fs = require("node:fs"); const [sha] = process.argv.slice(1); fs.writeFileSync("vendor/core.json", `${JSON.stringify(JSON.parse(fs.readFileSync(`vendor/core/${sha.slice(0, 12)}/core.json`)), null, 2)}\n`);' "$core"

#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/bump-body.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
cp "$root/ops/test/fixtures/core-bump-body/bump-pr-body.sh" "$scratch/body.sh"
mkdir -p "$scratch/game"
printf '{"core":"vendor/core/aaaaaaaaaaaa"}\n' > "$scratch/game/package.json"
printf 'moved\tblobs\nkept\t.\n' > "$scratch/selection"
core=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
if bash "$scratch/body.sh" "$scratch/selection" "$core" "$scratch/game" | grep -q '^## Prototype review$'; then
  echo 'baseline unexpectedly includes the review waiver' >&2
  exit 1
fi
patch --batch --fuzz=0 "$scratch/body.sh" < "$root/ops/patches/ogm-bump-pr-body-review.patch"
bash "$scratch/body.sh" "$scratch/selection" "$core" "$scratch/game" > "$scratch/body.md"
grep -q '^## Prototype review$' "$scratch/body.md"
grep -q '^none: core bump$' "$scratch/body.md"
grep -q 'Moved to bbbbbbbbbbbb: blobs' "$scratch/body.md"
grep -q 'Root gm CLI: kept on aaaaaaaaaaaa' "$scratch/body.md"

#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
source "$root/ops/test/lib.sh"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/release-note-guard.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
export OG_RELEASE_TEST_HOME="$tmp" GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=test@example.invalid
export GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=test@example.invalid
cp "$root/ops/test/fixtures/release-note-guard/og-batch.sh" "$tmp"
awk '/^--- og-local-ci\.sh$/ { exit } { print }' "$root/ops/patches/og-release-note-guard.patch" |
  patch --batch --fuzz=0 -p0 -d "$tmp"
sed -i 's/\$HOME/\$OG_RELEASE_TEST_HOME/g' "$tmp/og-batch.sh"
mkdir -p "$tmp/ogm-stack/packages/gm-cli"
ln -s "$root/packages/gm-cli/dist" "$tmp/ogm-stack/packages/gm-cli/dist"

git init -q -b main "$tmp/game"
cd "$tmp/game"
mkdir -p games/blobs/{qa,release-notes,src}
printf '{}\n' > games/blobs/gm.manifest.json
git add -A
git commit -qm base
base=$(git rev-parse HEAD)

# The first PR supplies a runtime change and its note.
git switch -qc first
printf 'runtime change\n' > games/blobs/src/controls.ts
printf '{"impact":"patch","text":"Fixed the controls"}\n' > games/blobs/release-notes/1.json
git add -A
git commit -qm first
first=$(git rev-parse HEAD)

# If CI removes the first PR, the second PR's apparent QA-only merge introduces the runtime change.
git switch -qc second "$base"
mkdir -p games/blobs/{qa,src}
printf 'runtime change\n' > games/blobs/src/controls.ts
printf 'QA wording\n' > games/blobs/qa/notes.md
git add -A
git commit -qm second
second=$(git rev-parse HEAD)

git switch -q main
bash "$tmp/og-batch.sh" "$tmp/game" "$base" "$first" "$second" > "$tmp/log"
assert_eq 'batch candidates: 1' "$(tail -n 1 "$tmp/log")"
assert_grep '2: exit=1' "$tmp/log"
assert_grep 'games/blobs/release-notes/<ticket>.json' "$tmp/og-merge-2.log"
echo 'release note merge guard tests passed'

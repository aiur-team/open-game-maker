#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/affected-integration.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/executor" "$tmp/bin" "$tmp/home/.config/ogm/env" "$tmp/home/ogm-stack/packages/gm-cli" "$tmp/repo/games/alpha" "$tmp/repo/games/beta"
cp "$root"/ops/test/fixtures/affected-games/*.sh "$tmp/executor/"
mkdir -p "$tmp/drift"
cp "$root"/ops/test/fixtures/affected-games/*.sh "$tmp/drift/"
sed -i 's/stale pr ref; retry/incompatible drift/' "$tmp/drift/og-batch.sh"
if patch --dry-run --batch --fuzz=0 -p0 -d "$tmp/drift" < "$root/ops/patches/og-affected-games.patch" > /dev/null; then
  echo 'patch accepted incompatible host drift' >&2; exit 1
fi
patch --batch --fuzz=0 -p0 -d "$tmp/executor" < "$root/ops/patches/og-affected-games.patch"
cp "$root/ops/patches/og-affected-games.ts" "$tmp/executor/"
# Redirect fixture-only host paths into the private test directory.
sed -i 's/\$HOME/\$OG_TEST_HOME/g' "$tmp/executor/"*.sh
ln -s "$root/packages/gm-cli/node_modules" "$tmp/home/ogm-stack/packages/gm-cli/node_modules"
chmod +x "$tmp/executor/"*.sh
printf 'OGM_BLOB_ROOT=fixture\n' > "$tmp/home/.config/ogm/env/games.env"
cat > "$tmp/bin/pnpm" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS"
STUB
cat > "$tmp/bin/fake-gh" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS"
STUB
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH" OG_TEST_HOME="$tmp/home" CALLS="$tmp/calls"
git -C "$tmp/repo" init -q
git -C "$tmp/repo" config user.name test
git -C "$tmp/repo" config user.email test@example.invalid
printf '{}\n' > "$tmp/repo/games/alpha/package.json"
printf '{}\n' > "$tmp/repo/games/beta/package.json"
printf '{}\n' > "$tmp/repo/package.json"
printf 'packages: []\n' > "$tmp/repo/pnpm-workspace.yaml"
printf 'importers:\n  games/alpha: {}\n  games/beta: {}\n' > "$tmp/repo/pnpm-lock.yaml"
git -C "$tmp/repo" add .
git -C "$tmp/repo" commit -qm base
base=$(git -C "$tmp/repo" rev-parse HEAD)
printf 'changed\n' > "$tmp/repo/games/alpha/change"
git -C "$tmp/repo" add .
git -C "$tmp/repo" commit -qm change
OG_CI_TREE="$tmp/repo" OG_CI_BASE="$base" "$tmp/executor/og-local-ci.sh" "fixture-$$" > "$tmp/ci.log"
[[ $(grep -c '^--filter ./games/alpha ' "$CALLS") == 3 ]]
! grep -q 'games/beta' "$CALLS"
# A selector crash must fail CI instead of reporting an empty selection.
mv "$tmp/executor/og-affected-games.ts" "$tmp/executor/selection.saved"
printf 'throw new Error("fixture failure");\n' > "$tmp/executor/og-affected-games.ts"
if OG_CI_TREE="$tmp/repo" OG_CI_BASE="$base" "$tmp/executor/og-local-ci.sh" "failure-$$" > "$tmp/ci-failure.log" 2>&1; then exit 1; fi
grep -q 'exit=2 og-ci' "$tmp/ci-failure.log"
mv "$tmp/executor/selection.saved" "$tmp/executor/og-affected-games.ts"
# Replace GitHub calls in this fixture with a local recorder; it performs no remote operation.
sed -i 's/\bgh\b/fake-gh/g' "$tmp/executor/og-merge.sh"
# A successful merge publishes exactly the saved selection.
cat > "$tmp/executor/og-local-ci.sh" <<'STUB'
#!/usr/bin/env bash
printf '1\n' > "$(dirname "$0")/.og-ci-$1.sha"
if [[ ${BAD_SELECTION:-0} == 0 ]]; then printf '0\nalpha\n' > "$(dirname "$0")/.og-ci-$1.selection"; fi
STUB
cat > "$tmp/executor/og-publish.sh" <<'STUB'
#!/usr/bin/env bash
printf 'publish %s\n' "$1" >> "$CALLS"
echo "exit=0 og-publish $1"
STUB
chmod +x "$tmp/executor/og-local-ci.sh" "$tmp/executor/og-publish.sh"
: > "$CALLS"
"$tmp/executor/og-merge.sh" 101 > "$tmp/merge.log"
grep -qx 'publish alpha' "$CALLS"
[[ $(grep -c '^publish ' "$CALLS") == 1 ]]
grep -q 'selection: publish games=\[alpha\]' "$tmp/merge.log"
# A missing selection stops before calling GitHub's merge operation.
: > "$CALLS"
if BAD_SELECTION=1 "$tmp/executor/og-merge.sh" 102 > "$tmp/failure.log"; then exit 1; fi
! grep -q '^pr merge ' "$CALLS"
echo 'affected game integration passed'

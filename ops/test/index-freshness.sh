#!/usr/bin/env bash
# #1433: a merged change to an index builder must flag and rebuild that index on the host; maps.index.json sat at its
# old build after the map search fix merged, and every `gm maps search` returned nothing for workers.
source "$(dirname "$0")/lib.sh"

script="$(cd "$(dirname "$0")/../bin" && pwd)/ogm-index-freshness"
asset_cards="$(cd "$(dirname "$script")/../../packages/asset-cards" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 OGM_INDEX_LOCK="$tmp/index.lock"
g() { git -c user.name=t -c user.email=t@example.invalid "$@"; }

repo=$tmp/repo root=$tmp/assets
g init -q -b main "$repo"
mkdir -p "$repo/scripts/assets" "$repo/packages/asset-cards/src" "$repo/packages/asset-cards/data" "$root/index" "$root/packs"
fixture_pack="$asset_cards/test/fixtures/library/packs/kenney-mini-dungeon"
test_pack="$root/packs/kenney-mini-dungeon"
mkdir -p "$test_pack/cards"
cp "$fixture_pack/collection.card.json" "$test_pack/"
cp "$fixture_pack/cards/character-orc.card.json" "$test_pack/cards/"
echo v1 >"$repo/scripts/assets/build_catalog.py"
echo v1 >"$repo/packages/asset-cards/src/build.ts"
echo v1 >"$repo/packages/asset-cards/src/maps.ts"
echo v1 >"$repo/packages/asset-cards/src/catalog-browser.ts"
echo v1 >"$repo/packages/asset-cards/src/catalog-kind.ts"
echo v1 >"$repo/packages/asset-cards/data/style-families.json"
g -C "$repo" add -A
GIT_COMMITTER_DATE='2026-11-20T00:00:00Z' g -C "$repo" commit -qm builders
ln -s "$asset_cards/dist" "$repo/packages/asset-cards/dist"
echo '{"packs":[]}' >"$root/catalog.json"
echo '{}' >"$root/index/maps.index.json"
touch -d '2026-11-24T00:00:00Z' "$root/catalog.json" "$root/index/maps.index.json"
node "$asset_cards/scripts/build-index.mjs" "$root" >/dev/null

# The heavy runner records each rebuild and runs the card writer on the small fixture.
# gm returns one map unless told to fail.
cat >"$tmp/run" <<EOS
#!/usr/bin/env bash
echo "\$*" >>"$tmp/runs"
case "\$*" in *maps\ index*) touch "$root/index/maps.index.json" ;;
  *cards:check*) node "$asset_cards/scripts/check-cards.mjs" "$root" ;;
  *index:build*) node "$asset_cards/scripts/build-index.mjs" "$root" ;;
  *build_catalog*) touch "$root/catalog.json" ;; esac
EOS
cat >"$tmp/gm" <<EOS
#!/usr/bin/env bash
[[ -e $tmp/empty ]] || echo '{"id":"t1:camp@v1"}'
EOS
chmod +x "$tmp/run" "$tmp/gm"
export OGM_INDEX_RUN=$tmp/run OGM_GM=$tmp/gm
run() { "$script" "$@" --repo "$repo" --root "$root"; }

rc=0; out=$(run check) || rc=$?
assert_eq "0:" "$rc:$out" "indexes built after their builders are fresh"

# Browser classification changes invalidate the saved category summaries, including registry-only changes.
for input in packages/asset-cards/src/catalog-browser.ts packages/asset-cards/src/catalog-kind.ts packages/asset-cards/data/style-families.json; do
  echo v2 >"$repo/$input"
  GIT_COMMITTER_DATE='2026-11-26T09:00:00Z' g -C "$repo" commit -qam "browser $input"
  touch -d '2026-11-24T00:00:00Z' "$root/index/cards.index.json" "$root/index/cards.ids.sqlite" "$root/index/catalog-search.sqlite"
  rc=0; out=$(run check) || rc=$?
  [[ $rc == 1 && $out == *"index/catalog-search.sqlite built 2026-11-24T00:00Z is older than its builder change"* ]] ||
    fail "browser summary input $input must make the snapshot stale: $rc $out"
  : >"$tmp/runs"
  run rebuild >/dev/null
  assert_eq "pnpm --filter @ogm/asset-cards index:build -- $root" "$(cat "$tmp/runs")" "browser changes rebuild cards"
done

# A map builder change merged into main after the last build (authored before it, as a branch would be).
g -C "$repo" checkout -q -b fix
echo v2 >"$repo/packages/asset-cards/src/maps.ts"
GIT_COMMITTER_DATE='2026-11-22T00:00:00Z' g -C "$repo" commit -qam 'map fix'
g -C "$repo" checkout -q main
GIT_COMMITTER_DATE='2026-11-26T10:26:00Z' g -C "$repo" merge -q --no-ff fix -m 'Merge map fix'
rc=0; out=$(run check) || rc=$?
assert_eq 1 "$rc" "a stale map index fails the check"
[[ $out == "index/maps.index.json built 2026-11-24T00:00Z is older than its builder change "*" 2026-11-26T10:26Z" ]] ||
  fail "check names the stale index and the merge that made it stale: $out"

rm "$tmp/runs"
out=$(run rebuild)
assert_eq "node packages/gm-cli/dist/index.js maps index" "$(cat "$tmp/runs")" "only the stale map index is rebuilt"
[[ $out == *"stale: index/maps.index.json"* && $out == *"exit=0 index-freshness" ]] || fail "rebuild log: $out"
rc=0; out=$(run check) || rc=$?
assert_eq "0:" "$rc:$out" "fresh after the rebuild"

# A catalog builder change also rebuilds the card index, whose search snapshot reads catalog.json.
rm "$tmp/runs"
echo v2 >"$repo/scripts/assets/build_catalog.py"
g -C "$repo" commit -qam catalog
touch -d '2026-11-24T00:00:00Z' "$root/catalog.json"
run rebuild >/dev/null
assert_eq "python3 -I scripts/assets/build_catalog.py
pnpm --filter @ogm/asset-cards index:build -- $root" "$(cat "$tmp/runs")" "catalog then card index"

# An interrupted card publication must be repaired even when its JSON is newer than the builders.
rm "$tmp/runs" "$root/index/cards.ids.sqlite"
touch -d '2026-11-28T00:00:00Z' "$root/index/catalog-search.sqlite"
rc=0; out=$(run check) || rc=$?
[[ $rc == 1 && $out == *"index/cards.ids.sqlite is missing"* && $out == *"index/catalog-search.sqlite predates index/cards.index.json"* ]] ||
  fail "incomplete SQLite publication: $rc $out"
run rebuild >/dev/null
assert_eq "pnpm --filter @ogm/asset-cards index:build -- $root" "$(cat "$tmp/runs")" "one build repairs both snapshots"

# Older writers can install legacy SQLite files after the new JSON, defeating mtime checks.
change_meta() {
  node --input-type=module - "$root/index/$1" "$2" "$3" <<'NODE'
import { DatabaseSync } from 'node:sqlite';
const [path, key, value] = process.argv.slice(2);
const db = new DatabaseSync(path);
db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(value, key);
db.close();
NODE
}
change_meta cards.ids.sqlite publishedFormat legacy
change_meta catalog-search.sqlite version 7
change_meta catalog-search.sqlite built 9999999999999
rc=0; out=$(run check) || rc=$?
[[ $rc == 1 && $out == *"index/cards.ids.sqlite has an unsupported format or does not match index/cards.index.json"* && $out == *"index/catalog-search.sqlite has an unsupported format"* ]] ||
  fail "legacy SQLite publications with current mtimes: $rc $out"
rm "$tmp/runs"
run rebuild >/dev/null
assert_eq "pnpm --filter @ogm/asset-cards index:build -- $root" "$(cat "$tmp/runs")" "one build upgrades both snapshots"
rc=0; out=$(run check) || rc=$?
assert_eq '0:' "$rc:$out" "the repaired formats are fresh"

# An older writer can publish a current-format file after the new builder was deployed.
node --input-type=module - "$root/index/catalog-search.sqlite" <<'NODE'
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.argv[2]);
db.prepare("DELETE FROM meta WHERE key = 'browserPaths'").run();
db.close();
NODE
rc=0; out=$(run check) || rc=$?
[[ $rc == 1 && $out == *"index/catalog-search.sqlite has an unsupported format"* ]] ||
  fail "missing browser summary must be rebuilt even when the snapshot is newer: $rc $out"
run rebuild >/dev/null
rc=0; out=$(run check) || rc=$?
assert_eq '0:' "$rc:$out" "the rebuilt browser summary is fresh"

# A current-format sidecar may still belong to a previous JSON generation.
cp -p "$root/index/cards.index.json" "$root/index/cards.next.json"
mv "$root/index/cards.next.json" "$root/index/cards.index.json"
rc=0; out=$(run check) || rc=$?
assert_eq '1:index/cards.ids.sqlite has an unsupported format or does not match index/cards.index.json
index/catalog-search.sqlite has an unsupported format or does not match index/cards.index.json' "$rc:$out" "sidecars for a different JSON generation are stale"
run rebuild >/dev/null
rc=0; out=$(run check) || rc=$?
assert_eq '0:' "$rc:$out" "the repaired sidecars match the current JSON"

# Intake atomically replaces cards. A matching SQLite publication still needs repairing if its sources changed.
card="$test_pack/cards/character-orc.card.json"
node --input-type=module - "$card" <<'NODE'
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
const path = process.argv[2];
const card = JSON.parse(readFileSync(path, 'utf8'));
writeFileSync(`${path}.next`, JSON.stringify({ ...card, title: 'Updated Orc' }));
renameSync(`${path}.next`, path);
NODE
rc=0; out=$(run check) || rc=$?
assert_eq '1:index/cards.ids.sqlite predates changes to pack directories or collection cards' "$rc:$out" "an atomic card edit marks the publication stale"
rm "$tmp/runs"
run rebuild >/dev/null
assert_eq "pnpm --filter @ogm/asset-cards index:build -- $root" "$(cat "$tmp/runs")" "one card build republishes the edited card"
rc=0; out=$(run check) || rc=$?
assert_eq '0:' "$rc:$out" "publications are fresh after the edited card is rebuilt"

# One refused card stops an update: it is named before the build, and in the log of a rebuild that it fails.
bad="$test_pack/cards/bad.card.json"
echo '{"schema":"ogm.asset-card/1.0"}' >"$bad"
before=$(stat -c %Y.%i "$root/index/cards.index.json")
rc=0; out=$(run cards 2>&1) || rc=$?
[[ $rc == 1 && $out == *"invalid card packs/kenney-mini-dungeon/cards/bad.card.json: "* && $out == *" 1 invalid"* ]] ||
  fail "the card check names the refused card: $rc $out"
assert_eq "$before" "$(stat -c %Y.%i "$root/index/cards.index.json")" "the card check writes no index"
rm "$root/index/cards.ids.sqlite"
rc=0; out=$(run rebuild) || rc=$?
[[ $rc == 1 && $out == *"rebuild cards FAILED"*"skipped invalid card packs/kenney-mini-dungeon/cards/bad.card.json: "* ]] ||
  fail "a failed rebuild says why: $rc $out"
rm "$bad"
rc=0; out=$(run cards) || rc=$?
[[ $rc == 0 && $out == *" 0 invalid"* ]] || fail "the card check passes valid cards: $rc $out"
run rebuild >/dev/null

# A checkout may get this check before building the new helper.
mv "$repo/packages/asset-cards/dist" "$tmp/dist"
rc=0; out=$(run check 2>&1) || rc=$?
assert_eq '1:index/cards.ids.sqlite publication check needs the @ogm/asset-cards build
index/catalog-search.sqlite publication check needs the @ogm/asset-cards build' "$rc:$out" "a missing checker schedules the card build"
mv "$tmp/dist" "$repo/packages/asset-cards/dist"

# A missing index is stale; an empty map search fails the rebuild and the smoke check.
rm "$root/index/maps.index.json"
rc=0; out=$(run check) || rc=$?
[[ $rc == 1 && $out == "index/maps.index.json is missing"* ]] || fail "missing index: $rc $out"
touch "$tmp/empty"
rc=0; out=$(run rebuild) || rc=$?
[[ $rc == 1 && $out == *"returned no maps"* && $out == *"exit=1 index-freshness" ]] || fail "empty search must fail: $out"
rc=0; run smoke >/dev/null || rc=$?
assert_eq 1 "$rc" "smoke fails on an empty search"

# One rebuild at a time; the health check stays quiet while one runs.
rm "$tmp/empty" "$root/index/maps.index.json"
exec 8>"$OGM_INDEX_LOCK"; flock 8
out=$(run rebuild)
assert_eq "index rebuild already running
exit=0 index-freshness" "$out" "a second rebuild steps aside"
rc=0; out=$(run check) || rc=$?
assert_eq "0:" "$rc:$out" "check is quiet during a rebuild"
exec 8>&-
echo "ok index-freshness"

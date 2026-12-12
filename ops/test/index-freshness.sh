#!/usr/bin/env bash
# #1433: a merged change to an index builder must flag and rebuild that index on the host; maps.index.json sat at its
# old build after the map search fix merged, and every `gm maps search` returned nothing for workers.
source "$(dirname "$0")/lib.sh"

script="$(cd "$(dirname "$0")/../bin" && pwd)/ogm-index-freshness"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 OGM_INDEX_LOCK="$tmp/index.lock"
g() { git -c user.name=t -c user.email=t@example.invalid "$@"; }

repo=$tmp/repo root=$tmp/assets
g init -q -b main "$repo"
mkdir -p "$repo/scripts/assets" "$repo/packages/asset-cards/src" "$root/index"
echo v1 >"$repo/scripts/assets/build_catalog.py"
echo v1 >"$repo/packages/asset-cards/src/build.ts"
echo v1 >"$repo/packages/asset-cards/src/maps.ts"
g -C "$repo" add -A
GIT_COMMITTER_DATE='2026-11-20T00:00:00Z' g -C "$repo" commit -qm builders
for f in catalog.json index/cards.index.json index/cards.ids.sqlite index/catalog-search.sqlite index/maps.index.json; do
  echo '{}' >"$root/$f" && touch -d '2026-11-24T00:00:00Z' "$root/$f"
done

# Fakes: the heavy runner records each rebuild and stamps the index it writes; gm returns one map unless told to fail.
cat >"$tmp/run" <<EOS
#!/usr/bin/env bash
echo "\$*" >>"$tmp/runs"
case "\$*" in *maps\ index*) touch "$root/index/maps.index.json" ;;
  *index:build*) touch "$root/index/cards.index.json" "$root/index/cards.ids.sqlite" "$root/index/catalog-search.sqlite" ;;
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
touch -d '2026-11-24T00:00:00Z' "$root/index/catalog-search.sqlite"
rc=0; out=$(run check) || rc=$?
[[ $rc == 1 && $out == *"index/cards.ids.sqlite is missing"* && $out == *"index/catalog-search.sqlite predates index/cards.index.json"* ]] ||
  fail "incomplete SQLite publication: $rc $out"
run rebuild >/dev/null
assert_eq "pnpm --filter @ogm/asset-cards index:build -- $root" "$(cat "$tmp/runs")" "one build repairs both snapshots"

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

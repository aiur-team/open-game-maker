#!/usr/bin/env bash
# Fixture test for ops/bin/ogm-retention: open tickets kept, closed past age quarantined, packs never selected.
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
source "$here/lib.sh"
tool=$here/../bin/ogm-retention

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
repo=$tmp/repo state=$tmp/state bin=$tmp/bin pw=$tmp/pw
mkdir -p "$repo/assets-local/review/101" "$repo/assets-local/review/202-intro/sub" "$repo/assets-local/review/202-intro/673-auto/78fbb8f3e" "$repo/assets-local/review/1052" "$repo/assets-local/review/2026-11-30" "$repo/assets-local/review/303" "$repo/assets-local/review/2022/999-auto/aaaaaaaaa" \
  "$repo/assets-local/review/404" "$repo/assets-local/review/606" "$repo/assets-local/review/707" "$repo/assets-local/review/808" "$repo/assets-local/review/blobs/505" "$repo/assets-local/review/202-intro/kept/deep" "$repo/assets-local/review/app/qa-e2e/abc" "$repo/assets-local/packs/kenney" \
  "$repo/ops/executor" "$repo/apps/web" "$bin" "$pw/chromium-1" "$pw/chromium-2" "$pw/notes" "$repo/assets-local/logs"
for f in 101/a.png 202-intro/673-auto/78fbb8f3e/final.png 1052/s.png 2026-11-30/d.png 202-intro/sub/draft.png 202-intro/raw.mp4 303/a.png 404/s.png 606/a.png 707/a.png 808/a.png blobs/505/s.png 202-intro/kept/deep/k.png app/qa-e2e/abc/s.png 2022/999-auto/aaaaaaaaa/s.png 2022/raw.mp4; do
  echo x > "$repo/assets-local/review/$f"
done
touch "$repo/assets-local/review/303/.keep" "$repo/assets-local/review/202-intro/kept/.keep" "$repo/assets-local/packs/kenney/orig.glb"
printf 'other:1\njudged:673@78fbb8f3e\njudgedskip:1052@953c5bc6\n' > "$repo/ops/executor/host-steps.done"
# A symlinked ticket dir and a symlinked file must never lead a rule into the packs.
ln -s ../packs/kenney "$repo/assets-local/review/909"
ln -s ../../packs/kenney/orig.glb "$repo/assets-local/review/202-intro/link.glb"
echo x > "$repo/assets-local/logs/run.log"
ln -s ../../logs/run.log "$repo/assets-local/review/202-intro/log.txt"
echo '{"devDependencies":{"@playwright/test":"1"}}' > "$repo/apps/web/package.json"
touch -d '60 days ago' "$pw/chromium-1" "$pw/chromium-2" "$pw/notes"
old=$(date -u -d '30 days ago' +%FT%TZ) recent=$(date -u -d '5 days ago' +%FT%TZ)
cat > "$bin/gh" <<EOF
#!/usr/bin/env bash
case \$3 in
  101) echo '{"state":"OPEN","closedAt":null,"labels":[]}' ;;
  404) exit 1 ;;
  707) echo '{"state":"CLOSED","closedAt":"$recent","labels":[]}' ;;
  808) echo '{"state":"CLOSED","closedAt":"$old","labels":[{"name":"keep"}]}' ;;
  *) echo '{"state":"CLOSED","closedAt":"$old","labels":[]}' ;;
esac
EOF
cat > "$bin/pnpm" <<EOF
#!/usr/bin/env bash
[[ \$1 == exec ]] && echo "  Install location:    $pw/chromium-2"
exit 0
EOF
printf '#!/usr/bin/env bash\nexit 0\n' > "$bin/npm"
chmod +x "$bin"/*
export PATH=$bin:$PATH OGM_REPO=$repo OGM_RETENTION_STATE=$state PLAYWRIGHT_BROWSERS_PATH=$pw
r=$repo/assets-local/review

"$tool" > "$tmp/dry"
assert_grep "WOULD	$r/202-intro/raw.mp4" "$tmp/dry"
assert_grep "WOULD	$r/202-intro/sub/draft.png" "$tmp/dry"
assert_grep "WOULD	$pw/chromium-1" "$tmp/dry"
assert_grep '#404 state unknown, kept' "$tmp/dry"
assert_grep "WOULD	$r/606	" "$tmp/dry"
assert_grep '#2022 has unjudged 999-auto stills, kept' "$tmp/dry"
for kept in 2022 101 202-intro/673-auto 202-intro/kept 303 404 707 808 909 1052 2026-11-30 blobs/ app/ packs/; do assert_not_grep "$r/$kept" "$tmp/dry"; done
assert_not_grep "$pw/chromium-2" "$tmp/dry"
assert_not_grep packs "$tmp/dry"
assert_grep "REFUSED	$r/202-intro/link.glb" "$tmp/dry"
assert_grep "REFUSED	$r/202-intro/log.txt" "$tmp/dry"
assert_not_grep "$pw/notes" "$tmp/dry"
[[ -f $r/202-intro/raw.mp4 ]] || fail 'dry run moved a file'

# Wrong roots stop the run before anything is selected.
! PLAYWRIGHT_BROWSERS_PATH=$tmp "$tool" > "$tmp/bad-pw" 2>&1 || fail 'browser path containing the repo accepted'
assert_grep 'contains the home or repo directory' "$tmp/bad-pw"
! OGM_REPO=$tmp "$tool" > "$tmp/bad-repo" 2>&1 || fail 'non-OGM repo root accepted'
assert_grep 'is not an OGM checkout' "$tmp/bad-repo"
# A browser path pointed into the packs never selects a pack.
mkdir -p "$repo/assets-local/packs/kenney-1"; touch -d '60 days ago' "$repo/assets-local/packs/kenney-1"
PLAYWRIGHT_BROWSERS_PATH=$repo/assets-local/packs "$tool" > "$tmp/pw-packs"
assert_grep "REFUSED	$repo/assets-local/packs/kenney-1" "$tmp/pw-packs"
assert_not_grep "WOULD	$repo/assets-local/packs" "$tmp/pw-packs"

# A done file with no judged lines (truncated, wrong file) keeps all review media.
cp "$repo/ops/executor/host-steps.done" "$tmp/done"
printf 'other:1\n' > "$repo/ops/executor/host-steps.done"
"$tool" > "$tmp/dry-empty"
assert_grep 'no judged lines in' "$tmp/dry-empty"
assert_not_grep "$r/" "$tmp/dry-empty"
cp "$tmp/done" "$repo/ops/executor/host-steps.done"

# Without the open-review-card hook, apply keeps all review media.
"$tool" --apply > "$tmp/apply0"
assert_grep 'open review cards unknown, skipped' "$tmp/apply0"
[[ -f $r/202-intro/raw.mp4 ]] || fail 'apply without protect hook moved review media'
rm -f "$state/caches.last"

# A failing hook keeps all review media.
OGM_RETENTION_PROTECT_CMD=false "$tool" --apply > "$tmp/apply1"
assert_grep 'protect command failed' "$tmp/apply1"
[[ -f $r/606/a.png ]] || fail 'apply with a failing protect hook moved review media'
rm -f "$state/caches.last"

# The hook's paths are kept even on a closed ticket past the age.
export OGM_RETENTION_PROTECT_CMD="echo assets-local/review/202-intro/sub/draft.png"
"$tool" --apply > "$tmp/apply"
[[ -f $r/202-intro/sub/draft.png ]] || fail 'open review card path (repo-relative) quarantined'
[[ ! -e $r/606 && -n $(find "$state/quarantine" -path '*/606/a.png') ]] || fail 'closed ticket dir not quarantined'
[[ -f $r/707/a.png && -f $r/808/a.png ]] || fail 'recent or keep-labelled ticket quarantined'
[[ -f $r/202-intro/kept/deep/k.png && -f $r/blobs/505/s.png ]] || fail 'nested .keep or game blobs dir quarantined'
[[ ! -e $r/202-intro/raw.mp4 && -f $r/202-intro/673-auto/78fbb8f3e/final.png && -f $r/101/a.png && -f $r/303/a.png ]] || fail 'apply selection'
[[ -f $repo/assets-local/packs/kenney/orig.glb && -f $repo/assets-local/logs/run.log && -d $pw/notes && -d $pw/chromium-2 && ! -e $pw/chromium-1 ]] || fail 'apply protections'
q=$(find "$state/quarantine" -name raw.mp4)
[[ -n $q ]] || fail 'raw.mp4 not quarantined'
ls "$state"/retention-*.log > /dev/null || fail 'no run log'

[[ -f $r/1052/s.png && -f $r/2026-11-30/d.png && -L $r/202-intro/link.glb && -f $repo/assets-local/packs/kenney/orig.glb ]] \
  || fail 'judgedskip, date-named, symlink or pack path moved'

# An unknown judged line keeps all review media.
cp "$repo/ops/executor/host-steps.done" "$tmp/done"
echo ' judged:what' >> "$repo/ops/executor/host-steps.done"
mkdir -p "$r/2021"; echo x > "$r/2021/a.png"
"$tool" --apply > "$tmp/apply-bad"
assert_grep "unknown judged line 'judged:what'" "$tmp/apply-bad"
[[ -f $r/2021/a.png ]] || fail 'unknown judged line moved review media'
cp "$tmp/done" "$repo/ops/executor/host-steps.done"

# Quarantine older than 48 h is purged; a fresh one stays.
mkdir -p "$state/quarantine/20200101T000000Z/x"
"$tool" --apply > "$tmp/apply2"
[[ ! -e $state/quarantine/20200101T000000Z && -n $(find "$state/quarantine" -name raw.mp4) ]] || fail 'quarantine expiry'
assert_grep 'caches: cleaned within 30 days' "$tmp/apply2"

# Low space runs the caches despite the monthly stamp; a failed listing leaves no stamp.
"$tool" --apply --if-free-below 1e9 > "$tmp/low"
assert_grep 'RAN	pnpm store prune' "$tmp/low"
rm -f "$state/caches.last"
printf '#!/usr/bin/env bash\nexit 1\n' > "$bin/pnpm"
"$tool" --apply > /dev/null
[[ ! -e $state/caches.last ]] || fail 'cache stamp written after a failed listing'

# Low-space trigger exits when there is room.
"$tool" --apply --if-free-below 0 | grep -q 'nothing to do' || fail 'free-space gate'
echo 'retention: ok'

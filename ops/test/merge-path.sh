#!/usr/bin/env bash
# core #2407, two merge-path defects of 2026-12-10:
# 1. og PR #1736 committed 23 MB of mock PNGs under games/goblin-cellar/review/; the release gate refused them only at
#    publish, after the merge, so every Goblin Cellar publish failed until a hotfix. The guard must refuse such a PR
#    before it merges, and must not refuse what the gate accepts (text, small images, files the PR did not touch).
# 2. og-merge 1725 fetched main 16 s after its merge, got the parent commit and published Blobs without the merged
#    change. og_publish_fetch_main must fetch until main contains the merge, and fail rather than publish an older main.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
# shellcheck source=ops/test/lib.sh
source "$root/ops/test/lib.sh"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/merge-path.XXXXXX")
pids=()
cleanup() { for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || :; done; rm -rf "$tmp"; }
trap cleanup EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t GIT_CONFIG_GLOBAL=/dev/null
guard=$root/ops/patches/og-review-media-guard.sh
big() { mkdir -p "$(dirname "$1")"; head -c 40000 /dev/urandom > "$1"; }

# --- 1. review-media guard
R=$tmp/og; git init -q -b main "$R"; cd "$R"
big games/dusk/review/22/old.mp4                     # already on main: the gate only sees what a publish changes
printf 'tiny' > games/dusk/review/22/notes.md
git add -A; git commit -qm base; base=$(git rev-parse HEAD)
check() { set +e; bash "$guard" "$R" "$base" HEAD > "$tmp/out" 2>&1; status=$?; set -e; }

git checkout -q -b ok "$base"
head -c 20000 /dev/urandom > games/dusk/review/22/small.png    # under the gate's 32 KiB limit
awk 'BEGIN { for (i = 0; i < 4000; i++) print "{\"line\": " i "}" }' > games/dusk/review/22/scores.json   # big, but text
big games/dusk/public/sprite.png                      # outside review/: the gate's lock check owns it, not this guard
printf 'more' >> games/dusk/review/22/notes.md
git rm -q games/dusk/review/22/old.mp4                # removing review media is the fix, never a refusal
git add -A; git commit -qm ok
check
assert_eq 0 "$status" "text, small images, deletions and files outside review/ must pass: $(cat "$tmp/out")"

git checkout -q -b bad "$base"
big games/goblin-cellar/review/1731/mocks/desert-final-landscape.png
big 'games/goblin-cellar/review/1731/refs/in game.PNG'   # case and spaces in the name
printf 'readme' > games/goblin-cellar/review/1731/README.md
git add -A; git commit -qm mocks
check
assert_eq 1 "$status" "big review media must fail"
assert_grep '== review-media FAIL games/goblin-cellar/review/1731/mocks/desert-final-landscape.png (39 KB)' "$tmp/out"
assert_grep '== review-media FAIL games/goblin-cellar/review/1731/refs/in game.PNG' "$tmp/out"
assert_grep 'assets-local/review/goblin-cellar/' "$tmp/out"
assert_not_grep 'README.md' "$tmp/out"

# A design target vendored in the game's lock (as Blobs' review/design-source/*.png are) is accepted, as the gate does;
# the same bytes under a restricted entry are not.
git checkout -q -b vendored "$base"
big games/blobs/review/design-source/pause.png
sum=$(sha256sum < games/blobs/review/design-source/pause.png); sum=${sum%% *}
lock() { printf '{"assets":[{"id":"t3:blobs/pause","sha256":"%s","path":"review/design-source/pause.png","source":"vendored","rights":{"redistribution":"%s"}}]}\n' "$sum" "$1" > games/blobs/assets.lock.json; }
lock free; git add -A; git commit -qm vendored
check
assert_eq 0 "$status" "a vendored, free design target must pass: $(cat "$tmp/out")"
lock none; git add -A; git commit -qm restricted
check
assert_eq 1 "$status" "a restricted lock entry does not vendor the bytes"

# An extensionless binary counts too (git sees NUL bytes).
git checkout -q -b blob "$base"
big games/dusk/review/22/capture.bin; git add -A; git commit -qm blob
check
assert_eq 1 "$status" "a big binary without a media extension must fail"

set +e; bash "$guard" "$R" 0000000000000000000000000000000000000000 HEAD > "$tmp/out" 2>&1; status=$?; set -e
assert_eq 2 "$status" "an unreadable diff must be its own exit code (og-batch retries it, reworks nobody)"

# --- 2. publish fetches until main contains the merge
cd "$tmp"
git init -q --bare -b main remote.git
git clone -q remote.git work 2> /dev/null; cd work
git commit -q --allow-empty -m parent; git push -q origin HEAD:main
parent=$(git rev-parse HEAD)
git commit -q --allow-empty -m merge; merge=$(git rev-parse HEAD)
git push -q origin "$merge:refs/heads/staging"         # the merge exists on GitHub but main does not show it yet
OG=$tmp/checkout; git clone -q "$tmp/remote.git" "$OG" 2> /dev/null
export OG_PUBLISH_REMOTE=$tmp/remote.git OG_PUBLISH_SHA_EVERY=1
# shellcheck source=ops/patches/og-publish-sha.sh
source "$root/ops/patches/og-publish-sha.sh"
fetch() { set +e; SHA=; (og_publish_fetch_main "$OG" && echo "SHA=$SHA") > "$tmp/out" 2>&1; status=$?; set -e; }

OG_PUBLISH_SHA='' fetch
assert_eq 0 "$status" "a hand publish without a merge publishes main"; assert_grep "SHA=$parent" "$tmp/out"

OG_PUBLISH_SHA=$merge OG_PUBLISH_SHA_WAIT=2 fetch
assert_eq 1 "$status" "main without the merge must not publish"
assert_grep "still lacks merge ${merge:0:9}" "$tmp/out"; assert_not_grep "SHA=" "$tmp/out"

(sleep 2; git -C "$tmp/work" push -q origin "$merge:main") & pids+=("$!")
OG_PUBLISH_SHA=$merge OG_PUBLISH_SHA_WAIT=30 fetch
assert_eq 0 "$status" "main gaining the merge must publish it: $(cat "$tmp/out")"
assert_grep "does not contain merge ${merge:0:9} yet" "$tmp/out"
assert_grep "SHA=$merge" "$tmp/out"; assert_grep "(contains merge ${merge:0:9})" "$tmp/out"

# A later main that contains the merge is fine: publish what main is now.
git commit -q --allow-empty -m later; later=$(git rev-parse HEAD); git push -q origin HEAD:main
OG_PUBLISH_SHA=$merge OG_PUBLISH_SHA_WAIT=0 fetch
assert_eq 0 "$status" "a main past the merge publishes"; assert_grep "SHA=$later" "$tmp/out"

echo 'merge path tests passed'

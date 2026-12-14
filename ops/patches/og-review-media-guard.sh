#!/usr/bin/env bash
# Usage: og-review-media-guard.sh <repo or tree> <base> [<head>]   (core #2407)
# Refuses review media committed into a game folder: a file the diff <base>..<head> adds or changes under
# games/<slug>/review/ that is binary (git numstat, or a media extension) and larger than the release gate's
# 32 KiB unvendored-binary limit, unless its bytes match a vendored, freely redistributable entry of the game's
# assets.lock.json (the same exception as services/commit boundary rule "vendored": Blobs' design-source targets are
# vendored this way). The release gate refuses such a file at
# publish time, after the merge, so every later publish of the game fails until a hotfix removes it
# (og PR #1736 added 23 MB of mocks under games/goblin-cellar/review/1731/; OG #1186 before it).
# Exit 0: none. Exit 1: one "== review-media FAIL <path>" line per file. Exit 2: the diff could not be read.
set -uo pipefail
R=$1 BASE=$2 HEAD=${3:-HEAD}
LIMIT=${OG_REVIEW_MEDIA_MAX_BYTES:-32768}
list=$(mktemp) || exit 2
trap 'rm -f "$list"' EXIT
git -C "$R" diff -z --numstat --no-renames --diff-filter=AM "$BASE" "$HEAD" -- 'games/*/review/*' > "$list" || {
  echo "== review-media: cannot diff ${BASE:0:9}..${HEAD:0:9}"; exit 2; }
# sha256 of every vendored, freely redistributable lock entry of a game at <head> (primary file and files[]).
vendored() {
  git -C "$R" show "$HEAD:games/$1/assets.lock.json" 2>/dev/null | python3 -c 'import json, sys
try: assets = json.load(sys.stdin).get("assets") or []
except ValueError: sys.exit(0)
for e in assets:
  if (e.get("source") or "vendored") == "vendored" and (e.get("rights") or {}).get("redistribution") == "free":
    for sha in [e.get("sha256")] + [f.get("sha256") for f in e.get("files") or []]:
      if sha: print(sha)'
}
bad=0
while IFS=$'\t' read -r -d '' added _ path; do
  if [[ $added != - ]]; then
    case ${path,,} in
      *.png | *.jpg | *.jpeg | *.gif | *.webp | *.avif | *.bmp | *.tif | *.tiff | *.mp4 | *.webm | *.mov | *.mkv | *.mp3 | *.wav | *.ogg | *.m4a | *.flac) ;;
      *) continue ;;
    esac
  fi
  size=$(git -C "$R" cat-file -s "$HEAD:$path" 2>/dev/null) || { echo "== review-media: cannot size $path"; exit 2; }
  ((size > LIMIT)) || continue
  slug=${path#games/}; slug=${slug%%/*}
  sha=$(git -C "$R" cat-file blob "$HEAD:$path" | sha256sum) || { echo "== review-media: cannot hash $path"; exit 2; }
  grep -qx "${sha%% *}" <(vendored "$slug") && continue
  echo "== review-media FAIL $path ($((size / 1024)) KB): review media does not go in the game repo; the release gate refuses it and blocks every publish of $slug. Stage it under assets-local/review/$slug/ and link it from the PR, then git rm --cached it from the branch."
  bad=1
done < "$list"
exit "$bad"

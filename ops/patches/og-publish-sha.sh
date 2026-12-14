#!/usr/bin/env bash
# Sourced by og-publish.sh (core #2407). og_publish_fetch_main fetches Open-Games main into refs/remotes/publish-base/main
# and sets SHA (the commit to publish) and FETCHED (epoch of the fetch). With OG_PUBLISH_SHA set (og-merge.sh and
# og-batch.sh pass the merge commit they just made), it fetches again until main contains that commit: og-merge 1725
# fetched main 16 s after its merge, got the parent (f1886eb, not 240aca7e) and published Blobs without the merged
# flames. Main never containing it within OG_PUBLISH_SHA_WAIT seconds (default 300) fails the publish loudly rather
# than publishing an older main.
og_publish_fetch_main() { # <checkout>
  local og=$1 url=${OG_PUBLISH_REMOTE:-https://github.com/its-everdred/Open-Games} need=${OG_PUBLISH_SHA:-}
  local wait=${OG_PUBLISH_SHA_WAIT:-300} every=${OG_PUBLISH_SHA_EVERY:-15} waited=0 try ok
  while :; do
    ok=1
    # Two slots can fetch at once: a lost race on the ref lock retries. A failed fetch must not publish the ref's older main.
    for try in 1 2 3; do
      git -C "$og" -c credential.helper='!gh auth git-credential' fetch -q --no-write-fetch-head "$url" +main:refs/remotes/publish-base/main && { ok=0; break; }
      sleep $((try * 5))
    done
    [ $ok = 0 ] || { echo "og-publish: fetching main failed 3 times"; return 1; }
    FETCHED=$(date +%s)
    SHA=$(git -C "$og" rev-parse --verify -q 'refs/remotes/publish-base/main^{commit}') || return 1
    [ -z "$need" ] && break
    git -C "$og" merge-base --is-ancestor "$need" "$SHA" 2>/dev/null && break
    if ((waited >= wait)); then
      echo "og-publish: main ${SHA:0:9} still lacks merge ${need:0:9} after ${waited}s; not publishing an older main"
      return 1
    fi
    echo "og-publish: main ${SHA:0:9} does not contain merge ${need:0:9} yet; fetching again in ${every}s"
    sleep "$every"; waited=$((waited + every))
  done
  echo "main ${SHA:0:9}${need:+ (contains merge ${need:0:9})}"
}

# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
# fixture padding
_bump_open_games(){
  local OG=/fixture/open-games
  [ $DRY = 1 ] && { log "open-games: would run bump-core.sh"; return; }
  # Every push to the bump branch fails the og-merge in flight ("Head branch was modified", exit 5): #867 sat 19 h (2026-11-22).
  # A held .og-merge.lock (an og-batch or og-merge) always defers: the old 'last log line is exit=' escape let a rebuild push mid-batch and void og-batch 085445Z's set (2026-11-23).
  # So skip when the open bump PR already pins this core (a re-run rewrote the same core as a new commit), and defer while its og-merge runs or waits.
  # A bump PR that conflicts with main is rebuilt from current main even when it pins this core (#867 conflicted after #762, 2026-11-22).
  local core pr mg; core=$(git -C "$STACK" rev-parse HEAD); read -r pr mg < <(gh pr view executor/core-bump -R its-everdred/open-games --json number,state,mergeable -q 'select(.state=="OPEN")|"\(.number) \(.mergeable)"' 2>/dev/null)
  if [ -n "$pr" ]; then
    [ "$mg" != CONFLICTING ] && gh api "repos/its-everdred/open-games/contents/vendor/core.json?ref=executor/core-bump" --jq .content 2>/dev/null | base64 -d 2>/dev/null | grep -q "\"sha\": *\"$core\"" && { "$E/bump-rerun.sh" "$pr" 7>&-; return; }   # a red bump re-runs when games main moves (#1258 sat red ~3 h after its fix merged, 2026-12-01)
    flock -n "$E/.og-merge.lock" true || { log "open-games: og-merge of bump PR #$pr in flight; bump to ${core:0:9} deferred"; return; }
  fi   # $core is read once: a concurrent stack update moved HEAD mid-bump and #867's title named 30814bf while it pinned b9e9fdc (2026-11-22)
  git -C "$OG" "${GH[@]}" fetch -q https://github.com/its-everdred/open-games +main:refs/remotes/bump-base/main && git -C "$OG" checkout -q -B executor/core-bump refs/remotes/bump-base/main || { log "open-games: fetch/checkout failed"; return; }   # own ref, not FETCH_HEAD: og-local-ci fetches in this checkout too, and a bump built on its PR head carried #884 into #867 (2026-11-22)
  [ -x "$OG/scripts/bump-core.sh" ] || { log "open-games: no scripts/bump-core.sh on main"; return; }   # checked after the fetch: a stale checkout never had it
  mkdir -p "$HOME/.cache/ogm-bump-tmp"; (cd "$OG" && TMPDIR="$HOME/.cache/ogm-bump-tmp" ./scripts/bump-core.sh "$core" >> "$LOG" 2>&1) || { log "open-games: bump script failed (/tmp $(df --output=avail -h /tmp | tail -1 | tr -d " ") free)"; return; }   # on disk, not the 16 GB /tmp tmpfs: stale agent checkouts filled it and five bumps failed at random steps, 19:33-22:01Z 2026-11-23
  git -C "$OG" diff --quiet && return
  # The tarballs rebuild with new bytes on every run: bump only when the pinned core commit changes (#241-#243 were churn).
  [ "$(git -C "$OG" show HEAD:vendor/core.json 2>/dev/null | grep -o '"sha": *"[0-9a-f]*"')" = "$(grep -o '"sha": *"[0-9a-f]*"' "$OG/vendor/core.json")" ] && { git -C "$OG" checkout -q -- . ; return; }
  (cd "$OG" && pnpm install --lockfile-only --no-frozen-lockfile --fix-lockfile >> "$LOG" 2>&1) || { log "open-games: lockfile refresh failed"; return; }   # the tarballs changed, so their sha512 in pnpm-lock must too (#157 broke main without this); --fix-lockfile because pnpm skips resolution when only a transitive tarball changed (#269, 2026-11-09)
  for t in "$OG"/vendor/core/*.tgz; do grep -qF "sha512-$(openssl dgst -sha512 -binary "$t" | base64 -w0)" "$OG/pnpm-lock.yaml" || { log "open-games: lockfile FAILED to pick up $(basename "$t"); bump not pushed"; git -C "$OG" checkout -q -- .; return; }; done
  git -C "$OG" add -A vendor pnpm-lock.yaml package.json pnpm-workspace.yaml 2>/dev/null; git -C "$OG" commit -qm "Bump Game Maker core to ${core:0:9}" && git -C "$OG" "${GH[@]}" push -qf https://github.com/its-everdred/open-games executor/core-bump && (gh pr view executor/core-bump -R its-everdred/open-games --json state -q .state 2>/dev/null | grep -qx OPEN || gh pr create -R its-everdred/open-games --head executor/core-bump --base main --title "Bump Game Maker core" --body "Automatic core bump to the latest open-game-maker main." >/dev/null || gh pr view executor/core-bump -R its-everdred/open-games --json state -q .state | grep -qx OPEN || { log "open-games: bump pushed but PR lookup failed; og-merge not started"; false; }) && log "open-games: core bump PR updated" && { n=$(gh pr view executor/core-bump -R its-everdred/open-games --json number,state -q 'select(.state=="OPEN")|.number') && [ -n "$n" ] && setsid -f nohup /fixture/executor/og-merge.sh "$n" > /fixture/executor/og-merge-$n.log 2>&1 < /dev/null 7>&- & log "open-games: og-merge started for bump PR"; }   # bumps merge on local CI green without the Executor (2026-11-13); only an OPEN bump PR counts: `gh pr view <branch>` also returns the last merged one, so a new bump reused merged #867 and never got a PR (2026-11-22); 7>&- so the merge does not inherit the checkout lock (it deadlocked og-publish, 2026-11-14); setsid -f so the lock-holding subshell never waits on the merge (it still did, deadlocking og-merge 430/441 for 30 min, 2026-11-15); gh pr view needs --json: bare, it fails on the classic-Projects deprecation and no bump og-merge started (2026-11-22)
}

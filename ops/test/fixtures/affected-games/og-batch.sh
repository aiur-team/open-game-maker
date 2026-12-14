#!/usr/bin/env bash
# og-local-ci runs as "og-local-ci.sh <id>-<k>": a label that starts with a digit, so og-dispatch-watchdog still sees CI in flight.
# Usage: og-batch.sh <pr>@<head sha>@<branch> ...   (host-steps.sh passes every ready Open-Games PR, in merge order)
# Batch merge, the aiur merge-queue pattern (Kevin 2026-11-23: "aiur repo merges a batch at a time, lets do the same"):
#  1. Merge the PRs in order onto a temporary worktree from current main. A PR whose head moved drops out (exit 5, no rework);
#     one that conflicts with main drops out with the conflict rework (exit 4); one that conflicts only with an earlier batch PR
#     waits for the next batch (exit 2).
#  2. Local CI once on that tree for the union of touched games (og-local-ci.sh in OG_CI_TREE mode, one game at a time).
#  3. Red: bisect in halves down to single PRs, running up to OG_CI_PARALLEL (default 2) sets at once, 1 while the 1-min load is
#     over 60. Only a PR red on its own is reworked, with its red lines. A network failure or kill (exit 2/137/143) reworks nobody:
#     its PRs retry in the next batch.
#  4. Merge the green set's PRs in order with --match-head-commit (refused = head moved, exit 5, no rework). Two green halves merge
#     together only when they touch different games and no shared files; otherwise the later one retries on the new main.
#     Tickets close as og-merge.sh closed them, then each touched game publishes once for the whole batch.
# Holds .og-merge.lock for the whole batch: hand og-merge.sh runs and auto-update's core-bump deferral key off it.
# Logs: stdout (host-steps sends it to og-merge-batch-<id>.log) carries the "exit=<n> og-publish <slug>" lines prod-freshness.py reads.
# Each PR's og-merge-<pr>.log gets an appended section ending "exit=<n> og-merge <pr>":
#   0 merged, 1 red on its own (reworked), 4 conflicts with main, 5 head moved, 2 retries in the next batch (no done key).
set -u
D=$(dirname "$(readlink -f "$0")"); R=its-everdred/open-games; OG=$HOME/games/open-games; DONE=$D/host-steps.done
GH=(-c 'credential.helper=!gh auth git-credential'); U=https://github.com/its-everdred/Open-Games
SHARED='^(vendor/|pnpm-lock\.yaml$|package\.json$|pnpm-workspace\.yaml$|tsconfig\.base\.json$|packages/)'
NET='unable to access|Connection timed out|Could not resolve host|HTTP 5[0-9][0-9]|error connecting|TLS handshake timeout|stale pr ref|died of signal|aiur is not running'
ID=${OG_BATCH_ID:-$(date -u +%Y%m%dT%H%M%SZ)}; T=$(mktemp -d "/tmp/og-batch-$ID.XXXX")
exec 9>"$D/.og-merge.lock"; flock 9
declare -A SHA BR OUT RT
order=()
for a in "$@"; do P=${a%%@*}; rest=${a#*@}; SHA[$P]=${rest%%@*}; BR[$P]=${rest#*@}; order+=("$P"); done
for P in "${order[@]}"; do printf '\n== %s og-batch %s: PR #%s at %s, batch [%s]\n' "$(date -u +%FT%TZ)" "$ID" "$P" "${SHA[$P]:0:9}" "${order[*]}" >> "$D/og-merge-$P.log"; done
echo "$(date -u +%FT%TZ) og-batch $ID: [${order[*]}]"
plog(){ local P=$1; shift; echo "$*" >> "$D/og-merge-$P.log"; echo "#$P: $*"; }
ticket(){ echo "${BR[$1]}" | sed -n 's#^aiur/\([0-9][0-9]*\).*#\1#p'; }
# Final outcome of one PR. Every outcome but a retry writes its done key, as host-steps did before batching.
fin(){ local P=$1 r=$2; [ -n "${OUT[$P]:-}" ] && return; OUT[$P]=$r
  [ "$r" = 2 ] || echo "merge:$P@${SHA[$P]}" >> "$DONE"
  echo "exit=$r og-merge $P" >> "$D/og-merge-$P.log"; echo "exit=$r host-steps merge $P" >> "$D/host-steps.log"; echo "#$P: exit=$r"; }
cleanup(){ cd /; for w in "$HOME"/.aiur/w/og-ci-b"$ID"-*; do [ -d "$w" ] && git -C "$OG" worktree remove --force "$w" 2>/dev/null; done; git -C "$OG" worktree prune; rm -rf "$T" /tmp/og-ci-"$ID"-*; }
trap cleanup EXIT

refs=(); for P in "${order[@]}"; do refs+=("+refs/pull/$P/head:refs/remotes/pr/$P"); done
if ! git -C "$OG" "${GH[@]}" fetch -q $U "+main:refs/remotes/og-batch/main" "${refs[@]}"; then
  echo "fetch failed: every PR retries next batch"; for P in "${order[@]}"; do fin "$P" 2; done; exit 2; fi
BASE=$(git -C "$OG" rev-parse refs/remotes/og-batch/main); echo "main ${BASE:0:9}"

# 1. Head check, then merge in order onto main.
W0=$HOME/.aiur/w/og-ci-b$ID-0; git -C "$OG" worktree prune; git -C "$OG" worktree add -q --detach "$W0" "$BASE" || { for P in "${order[@]}"; do fin "$P" 2; done; exit 2; }
inb=()
for P in "${order[@]}"; do
  if [ "$(git -C "$OG" rev-parse "refs/remotes/pr/$P")" != "${SHA[$P]}" ]; then
    want=$(timeout 60 gh pr view "$P" -R $R --json headRefOid -q .headRefOid 2>/dev/null)
    if [ -n "$want" ] && [ "$want" != "${SHA[$P]}" ]; then plog "$P" "head moved to ${want:0:9}; the new head merges in a later batch"; fin "$P" 5
    else plog "$P" "stale pr ref; retry"; fin "$P" 2; fi; continue; fi
  if git -C "$W0" -c user.name=ci -c user.email=ci@local merge -q --no-ff --no-edit "${SHA[$P]}" >/dev/null 2>&1; then inb+=("$P"); continue; fi
  git -C "$W0" merge --abort 2>/dev/null
  if git -C "$OG" merge-tree --write-tree "$BASE" "${SHA[$P]}" >/dev/null 2>&1; then plog "$P" "conflicts with an earlier PR of this batch; next batch"; fin "$P" 2; continue; fi
  plog "$P" "conflicts with main"
  ct=$(ticket "$P")
  if [ -n "$ct" ] && ! grep -qx "conflict:$P@${SHA[$P]}" "$DONE"; then echo "conflict:$P@${SHA[$P]}" >> "$DONE"
    timeout 60 gh issue view "$ct" -R $R --json labels -q '[.labels[].name]|any(.=="agent:paused" or .=="agent:parked")' 2>/dev/null | grep -q true || "$D/og-rework.sh" "$ct" "Your PR #$P conflicts with main at ${SHA[$P]:0:9}. Merge origin/main into the branch, resolve the conflicts, rerun your game's typecheck, test and build, push, and mark the PR ready; it merges and publishes on green."
  fi
  fin "$P" 4
done
[ ${#inb[@]} = 0 ] && { echo "nothing left to test"; exit 0; }

# 2-3. CI on the whole set, then bisect red sets in halves. A set is a space-separated PR list; set k's tree is og-ci-b<id>-<k>.
build(){ # <k> <prs...>: worktree of main + these PRs in order; set 0 is the one built above
  local k=$1 w=$HOME/.aiur/w/og-ci-b$ID-$1 P; shift; [ "$k" = 0 ] && return 0
  git -C "$OG" worktree add -q --detach "$w" "$BASE" || return 1
  for P in "$@"; do git -C "$w" -c user.name=ci -c user.email=ci@local merge -q --no-ff --no-edit "${SHA[$P]}" >/dev/null 2>&1 || { git -C "$w" merge --abort 2>/dev/null; return 1; }; done; }
queue=("${inb[*]}"); greens=(); k=0; n_sets=0
while [ ${#queue[@]} -gt 0 ]; do
  par=${OG_CI_PARALLEL:-2}; awk -v l="$(cut -d' ' -f1 /proc/loadavg)" 'BEGIN{exit !(l>60)}' && par=1
  round=("${queue[@]:0:$par}"); queue=("${queue[@]:$par}"); labels=(); pids=()
  for set in "${round[@]}"; do
    [ $n_sets = 0 ] || k=$((k+1)); n_sets=$((n_sets+1))
    if ! build "$k" $set; then echo "set $k [$set] does not merge on its own; its PRs retry next batch"; for P in $set; do plog "$P" "subset [$set] did not merge cleanly; next batch"; fin "$P" 2; done; continue; fi
    echo "$set" > "$T/$k.set"
    echo "$(date -u +%FT%TZ) CI set $k [$set] (parallel $par, load $(cut -d' ' -f1 /proc/loadavg))"
    ( cd /; OG_CI_TREE=$HOME/.aiur/w/og-ci-b$ID-$k OG_CI_BASE=$BASE "$D/og-local-ci.sh" "$ID-$k" > "$T/$k.log" 2>&1; echo $? > "$T/$k.rc" ) &
    labels+=("$k"); pids+=($!)
  done
  for p in "${pids[@]}"; do wait "$p"; done
  for k2 in "${labels[@]}"; do
    set=$(cat "$T/$k2.set"); rc=$(cat "$T/$k2.rc" 2>/dev/null || echo 143); w=$HOME/.aiur/w/og-ci-b$ID-$k2
    git -C "$w" diff --name-only "$BASE" HEAD > "$T/$k2.files" 2>/dev/null
    [ "$k2" = 0 ] || git -C "$OG" worktree remove --force "$w" 2>/dev/null
    echo "set $k2 [$set]: exit $rc"; sed 's/^/  /' "$T/$k2.log" | tail -40
    for P in $set; do { echo "-- CI set $k2 [$set]: exit $rc"; tail -30 "$T/$k2.log"; } >> "$D/og-merge-$P.log"; done
    if [ "$rc" = 0 ]; then greens+=("$k2")
    elif [ "$rc" = 2 ] || [ "$rc" = 137 ] || [ "$rc" = 143 ] || tail -5 "$T/$k2.log" | grep -qaE "$NET"; then   # not the PRs' fault: retry, rework nobody (#410, 2026-11-14)
      for P in $set; do plog "$P" "network failure or kill (exit $rc); retrying next batch"; fin "$P" 2; done
    else
      read -r -a s <<< "$set"
      if [ ${#s[@]} -gt 1 ]; then h=$(( ${#s[@]} / 2 )); queue+=("${s[*]:0:$h}" "${s[*]:$h}"); echo "set $k2 red: bisecting"
      else P=${s[0]}; t=$(ticket "$P")
        if [ "${BR[$P]}" = executor/core-bump ]; then   # the core bump merges here too (2026-11-15)
          [ -n "${HS_ATTENTION:-}" ] && echo "- $(date -u +%H:%MZ) host-steps: core bump PR #$P red at ${SHA[$P]:0:9} (exit $rc); read executor/og-merge-$P.log and fix or file in core" >> "$HS_ATTENTION"
        elif [ -n "$t" ] && [ "$(timeout 60 gh pr view "$P" -R $R --json state -q .state 2>/dev/null)" = OPEN ]; then
          why=$(cat "$T/$k2.log" /tmp/og-ci-"$ID-$k2"-*.log 2>/dev/null | grep -aE ' FAIL |Error|error TS|✗|×|exit=[1-9]' | grep -av console | head -12 | cut -c1-220)
          "$D/og-rework.sh" "$t" "Local CI red at ${SHA[$P]:0:9} on main ${BASE:0:9} (executor/og-merge-$P.log): $why -- fix it, run the game's whole suite (pnpm --filter @game/<game> test) and its production build, then mark the PR ready again; it merges and publishes automatically on green."
        fi
        fin "$P" 1
      fi
    fi
  done
done
git -C "$OG" worktree remove --force "$W0" 2>/dev/null

# 4. Merge. The first green set (in test order: the whole batch when it was green) always; a later green set only when neither it
# nor anything chosen touches shared files and their games and files are disjoint (game CI is per game, so they were tested as merged).
games(){ sed -n 's#^games/\([^/]*\)/.*#\1#p' "$T/$1.files" | sort -u; }
chosen=(); cg=""; cshared=0; cf=""
for g in "${greens[@]}"; do
  gs=$(grep -cE "$SHARED" "$T/$g.files"); gg=$(games "$g")
  if [ ${#chosen[@]} = 0 ] || { [ "$gs" = 0 ] && [ "$cshared" = 0 ] && [ -z "$(comm -12 <(echo "$cg") <(echo "$gg"))" ] && [ -z "$(comm -12 <(echo "$cf") <(sort -u "$T/$g.files"))" ]; }; then
    chosen+=("$g"); cf=$(printf '%s\n' "$cf" | cat - "$T/$g.files" | sed '/^$/d' | sort -u); cg=$(printf '%s\n%s\n' "$cg" "$gg" | sed '/^$/d' | sort -u); [ "$gs" = 0 ] || cshared=1
  else for P in $(cat "$T/$g.set"); do plog "$P" "green, but tested apart from the merged set; retries on the new main"; fin "$P" 2; done; fi
done
cc(){ g=$(gh pr view "$P" -R $R --json files -q '.files[].path' | sed -n 's#^games/\([^/]*\)/.*#\1#p' | sort -u | head -1); s=$(gh pr view "$P" -R $R --json mergeCommit -q .mergeCommit.oid)
  [ -n "$g" ] && [ -n "$s" ] || return 0
  git -C "$OG" fetch -q origin 2>/dev/null   # the API rev-parses the merge sha in this checkout and 500s until it is fetched (#276/#413/#410, 2026-11-14)
  for i in 1 2 3 4 5 6; do v=$(cd "$HOME/ogm-stack" && node packages/gm-cli/dist/index.js review close-check "$g" "$1" "$s" 2>>"$D/og-merge-$P.closecheck.log" | tail -1); [ -n "$v" ] && break; sleep 30; done; echo "$v"; }
merged=(); pubg=""
for g in "${chosen[@]}"; do stop=""
  for P in $(cat "$T/$g.set"); do
    [ -n "$stop" ] && { plog "$P" "an earlier PR of its tested set did not merge; retries next batch"; fin "$P" 2; continue; }
    if ! gh pr merge "$P" --merge --match-head-commit "${SHA[$P]}" -R $R >> "$D/og-merge-$P.log" 2>&1; then
      want=$(timeout 60 gh pr view "$P" -R $R --json headRefOid -q .headRefOid 2>/dev/null)
      if [ -n "$want" ] && [ "$want" != "${SHA[$P]}" ]; then plog "$P" "merge refused: head moved to ${want:0:9}"; fin "$P" 5
      else plog "$P" "merge refused at an unmoved head (conflict with a PR merged just before, or GitHub); retries next batch"; fin "$P" 2; fi
      stop=1; continue; fi
    plog "$P" "merged"; merged+=("$P")
    # A PR body without "Closes #<n>" left its ticket open after merge (#328/#327); a review-phase ticket closes only once Kevin approved it (core #786); 'Refs #n' keeps it open (#440).
    t=$(ticket "$P"); body=$(gh pr view "$P" -R $R --json body -q .body)
    [ -n "$t" ] && echo "$body" | grep -qiE "^(refs|part of|towards) #$t\b" && ! echo "$body" | grep -qiE "(closes|fixes|resolves) #$t\b" && { plog "$P" "PR #$P only refs #$t; ticket stays open"; RT[$P]=$t; t=""; }
    [ -n "$t" ] && { v=$(cc "$t"); [ "$v" = allowed ] || { plog "$P" "review close-check for #$t: ${v:-error}; ticket stays open"; RT[$P]=$t; gh issue reopen "$t" -R $R >/dev/null 2>&1; t=""; }; }
    [ -n "$t" ] && [ "$(gh issue view "$t" -R $R --json state -q .state)" = OPEN ] && gh issue close "$t" -R $R --comment "Executor: PR #$P merged." >/dev/null && plog "$P" "closed #$t"
    pubg=$(printf '%s\n%s\n' "$pubg" "$(gh pr view "$P" -R $R --json files -q '.files[].path' | sed -n 's#^games/\([^/]*\)/.*#\1#p')" | sed '/^$/d' | sort -u)
  done
done
# A shared change (core bump in vendor/, lockfile, packages/) changes every game: publish all registered games. Bump #997 merged core 2fa2 and published nothing, so the iOS fix sat unshipped (2026-11-24).
for P in "${merged[@]}"; do gh pr view "$P" -R $R --json files -q '.files[].path' | grep -qE '^(vendor/|packages/|pnpm-lock\.yaml$)' && { all=$("$D/og-publish-all.sh" "$pubg") || all=$(cut -f1 "$D/shell-games.tsv" | grep -v "^#"); echo "$all" | grep '^publish skipped' | while read -r l; do plog "$P" "$l"; done; pubg=$(printf '%s\n%s\n' "$pubg" "$(echo "$all" | grep -v '^publish skipped')" | sed '/^$/d' | sort -u); }; done
# Every touched game publishes, deletions included: #948 (gm.manifest.json +0 -4) left Blobs unpublished for 5 h under select(.additions>0) (2026-11-23).
# Merged games go to prod at once (Kevin 2026-11-13), each game once per batch; a publish failure is reported, the merges stand.
for g in $pubg; do for try in 1 2 3; do o=$("$D/og-publish.sh" "$g" 2>&1 | tail -3); echo "$o" | tail -2; echo "$o" | grep -qE "exit=0 og-publish|aborted due to timeout" && break; echo "$o" | grep -qiE "ECONNRESET|ECONNREFUSED|ETIMEDOUT|socket hang up|fetch failed|HTTP 50[234]" || break; sleep 120; done   # retry a dropped connection only (2026-11-16; enforced 2026-11-29)
  for P in "${merged[@]}"; do echo "publish $g: $(echo "$o" | tail -1 | sed 's/^exit=/rc=/') (og-merge-batch-$ID.log)" >> "$D/og-merge-$P.log"; done; done
# A merged round Kevin hasn't approved left its ticket open with no new round for him (#42, #836, 2026-11-22): ask for the review round.
for P in "${merged[@]}"; do rt=${RT[$P]:-}
  [ -n "$rt" ] && ! gh issue view "$rt" -R $R --json labels -q '[.labels[].name]|any(.=="agent:paused" or .=="agent:parked")' | grep -q true && "$D/decide.sh" og "$rt" "Executor: PR #$P merged and published. Post the review round for Kevin now from the live build: phone clip or stills, one line on what changed, known limitations, 3-6 decisions (only an Approve / Needs changes confirmation if Kevin supplied the asset himself). If a round for this head is already on his page, do nothing. Stay open for his verdict." 2>&1 | tail -1
  fin "$P" 0; done
for P in "${order[@]}"; do fin "$P" 2; done   # anything not decided above retries
echo "exit=0 og-batch $ID"

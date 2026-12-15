#!/usr/bin/env bash
# codex-reconcile.sh [--dry-run]: one pass over the tickets the Codex driver launched (~/.local/state/ogm/codex-driver/
# <og|core>-<n>/), deciding each from the worker unit, its log, the issue labels and the aiur/<n> PR. One line per
# ticket: `<kind>#<n> <VERDICT> <detail>`; last line `exit=<n> codex-reconcile`.
#   RUNNING  unit active, log moved in the last 90 min              -> nothing
#   STALE    unit active, log idle 90+ min                          -> report only (Executor: read the log, stop or wait)
#   HELD     agent:paused / hold:* / pc:*                           -> nothing (frozen, as host-steps does)
#   DONE     issue closed                                           -> nothing
#   MERGE    ready PR (games: host-steps batches it, or og-merge by hand; core: ship-on-green on green `required`)
#                                                                   -> set agent:ci-wait
#   WAIT     ready PR with checks pending, or agent:human-review    -> nothing
#   RED      core ready PR with `required` red                      -> resume with the failing checks
#   REWORK   agent:rework (og-rework/decide.sh comment)             -> resume with the newest Executor comments
#   CONTINUE worker exited with a draft PR                          -> resume: finish, review, mark ready
#   RESTART  worker exited with no PR                               -> resume the thread (or a cold start without one)
#   ERROR    second RESTART/CONTINUE with no progress               -> agent:error + HS_ATTENTION line; Executor decides
# Only these routine moves are made, and only without --dry-run. Resumes go through codex-launch.sh, which keeps the
# usage gate (it refuses at 98 % weekly). A ticket whose PR has an og-merge in flight is left alone.
set -uo pipefail
D=$(dirname "$(readlink -f "$0")"); ST=${CODEX_DRIVER_STATE:-$HOME/.local/state/ogm/codex-driver}
dry=0; [ "${1:-}" = --dry-run ] && dry=1
IDLE=${CODEX_IDLE_MIN:-90}; now=$(date +%s); acted=0
out() { echo "$kind#$n $*"; }
act() {  # <launch args…>: resume/restart through the launcher; counts attempts per head
  [ $dry = 1 ] && { echo "  DRY: codex-launch.sh $*"; return; }
  "$D/codex-launch.sh" "$@" 2>&1 | tail -1 | sed 's/^/  /'; acted=$((acted+1))
}
label() { [ $dry = 1 ] && { echo "  DRY: gh issue edit $n $*"; return; }; gh issue edit "$n" -R "$repo" "$@" >/dev/null && acted=$((acted+1)); }

for sd in "$ST"/og-[0-9]* "$ST"/core-[0-9]*; do
  [ -d "$sd" ] || continue
  b=$(basename "$sd"); kind=${b%-*} n=${b#*-}
  case $kind in og) repo=its-everdred/open-games;; core) repo=its-everdred/open-game-maker;; *) continue;; esac
  unit=$(cat "$sd/unit" 2>/dev/null)
  [ -n "$unit" ] || continue   # a dry-run or a refused launch: never started by the driver
  if [ -n "$unit" ] && systemctl --user is-active -q "$unit"; then
    age=$(( (now - $(stat -c %Y "$sd/log" 2>/dev/null || echo "$now")) / 60 ))
    if [ $age -ge "$IDLE" ]; then out "STALE unit=$unit log idle ${age} min (read $sd/log; stop with systemctl --user stop $unit)"
    else out "RUNNING unit=$unit log ${age} min ago thread=$(cat "$sd/thread" 2>/dev/null)"; fi
    continue
  fi
  info=$(gh issue view "$n" -R "$repo" --json state,labels -q '"\(.state) \([.labels[].name]|join(" "))"' 2>/dev/null) || { out "SKIP issue unreadable"; continue; }
  st=${info%% *}; labels=" ${info#* } "
  [ "$st" = CLOSED ] && { out "DONE closed (last exit=$(cat "$sd/exit" 2>/dev/null))"; continue; }
  held=$(tr ' ' '\n' <<<"$labels" | grep -E '^(agent:paused|hold:.*|pc:.*)$' | tr '\n' ' ')
  [ -n "$held" ] && { out "HELD $held"; continue; }
  pr=$(gh pr list -R "$repo" --state open --limit 300 --json number,isDraft,headRefName,headRefOid \
        -q ".[]|select(.headRefName|test(\"^aiur/$n(-|\$)\"))|\"\(.number) \(.isDraft) \(.headRefOid)\"" 2>/dev/null | head -1)
  prn=${pr%% *}; draft=$(cut -d' ' -f2 <<<"$pr"); head=$(cut -d' ' -f3 <<<"$pr")
  if [ -n "$prn" ] && [ -n "$("$D/procs.sh" "og-merge\.sh $prn( |\$)")" ]; then out "WAIT og-merge in flight on PR #$prn"; continue; fi
  ex=$(cat "$sd/exit" 2>/dev/null); since=$(cat "$sd/started_at" 2>/dev/null)
  att=$(cat "$sd/attempts" 2>/dev/null || echo 0); key="${head:-nopr}"

  if [[ $labels == *" agent:rework "* ]]; then
    out "REWORK exit=$ex PR=${prn:-none}: resume with the newest Executor comments"
    if [ -s "$sd/thread" ]; then act --resume "$kind" "$n"; else act "$kind" "$n"; fi
    [ $dry = 1 ] || echo 0 > "$sd/attempts"; continue
  fi
  if [ -n "$prn" ] && [ "$draft" = false ]; then
    if [ $kind = core ]; then
      req=$(gh api "repos/$repo/commits/$head/check-runs" -q '[.check_runs[]|select(.name=="required")][0].conclusion // "pending"' 2>/dev/null)
      if [ "$req" = failure ]; then
        fails=$(gh api "repos/$repo/commits/$head/check-runs" -q '.check_runs[]|select(.conclusion=="failure")|"\(.name): \(.html_url)"' 2>/dev/null | head -8 | paste -sd';' -)
        out "RED PR #$prn required=failure ($fails): resume with the failures"
        act --resume --note "CI is red on PR #$prn at $head. Failing checks: $fails. Read the logs (gh run view --log-failed), fix, push, rerun the agent review, keep the PR ready." "$kind" "$n"; continue
      fi
      [ "$req" = success ] && out "MERGE PR #$prn required=success: ship-on-green merges it" || out "WAIT PR #$prn ready, required=$req"
    else
      out "MERGE PR #$prn ready: host-steps batches it (by hand: cd $D && ./og-merge.sh $prn > og-merge-$prn.log 2>&1)"
    fi
    [[ $labels == *" agent:ci-wait "* ]] || label --add-label agent:ci-wait --remove-label agent:in-progress --remove-label agent:human-review
    [ $dry = 1 ] || echo 0 > "$sd/attempts"; continue
  fi
  if [[ $labels == *" agent:human-review "* ]]; then out "WAIT human-review (round with Kevin) PR=${prn:-none} draft=${draft:-}"; continue; fi
  # Worker exited and handed nothing off: one retry per PR head (or per no-PR state), then error.
  if [ "$(cat "$sd/attempts.key" 2>/dev/null)" = "$key" ] && [ "$att" -ge 1 ]; then
    out "ERROR exit=$ex PR=${prn:-none}: no progress after a retry; agent:error (Executor: read $sd/log)"
    label --add-label agent:error --remove-label agent:in-progress
    [ $dry = 0 ] && [ -n "${HS_ATTENTION:-}" ] && echo "- $(date -u +%H:%MZ) codex-reconcile: $kind#$n errored twice with no progress (PR ${prn:-none}); read $sd/log" >> "$HS_ATTENTION"
    continue
  fi
  if [ -n "$prn" ]; then
    out "CONTINUE exit=$ex draft PR #$prn: resume to finish, review and mark ready"
    note="Your turn ended with PR #$prn still a draft. Finish the work, run the agent review, then gh pr ready and set agent:ci-wait. If you are blocked, write why in the workpad and set agent:human-review."
  else
    out "RESTART exit=$ex no PR: resume the thread$([ -s "$sd/thread" ] || echo ' (no thread: cold start)')"
    note="Your turn ended without a PR. Continue the ticket: commit, push aiur/$n, open the draft PR, and hand off as the Driver overrides say."
  fi
  if [ $dry = 0 ]; then echo "$key" > "$sd/attempts.key"; echo $((att + 1)) > "$sd/attempts"; fi
  if [ -s "$sd/thread" ]; then act --resume --note "$note" "$kind" "$n"; else act "$kind" "$n"; fi
done
echo "exit=0 codex-reconcile acted=$acted$([ $dry = 1 ] && echo ' (dry-run)')"

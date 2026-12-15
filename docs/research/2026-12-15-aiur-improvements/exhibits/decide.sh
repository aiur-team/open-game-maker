#!/usr/bin/env bash
# decide.sh <og|core> <ticket> <decision text>: deliver an Executor decision on a creator pick so the worker acts on it.
# Comments it on the issue, then `aiur-main rework --reason` (a worker that posted its round sits in human-review/ci-wait and
# takes no turn, so `aiur-main message` alone never reached 16 Dusk Helm workers, 2026-11-19). Clears agent:error first.
# Ends `exit=<n> decide <ticket>`.
set -u
case "${1:-}" in og) R=its-everdred/open-games; C=$HOME/games/open-games;; core) R=its-everdred/open-game-maker; C=$HOME/games/open-game-maker-2000;; *) echo "usage: decide.sh <og|core> <ticket> <text>"; exit 2;; esac
T=$2; shift 2; X="$*"; D=$(dirname "$(readlink -f "$0")")
# A closed ticket never dispatches, so a decision on one is lost: og#1719 closed 01:35Z, Kevin's "flip the wall halves" note landed
# 02:23Z as comment + agent:rework and sat unread until he asked again (2026-12-11, og#1770). Reopen it first (REST: gh GraphQL writes hit a secondary limit).
if [ -z "${DRY:-}" ] && [ "$(gh api "repos/$R/issues/$T" -q .state 2>/dev/null)" = closed ]; then
  gh api -X PATCH "repos/$R/issues/$T" -f state=open >/dev/null && { echo "reopened #$T (was closed)"; gh api -X DELETE "repos/$R/issues/$T/labels/agent:done" >/dev/null 2>&1 && echo "dropped agent:done on #$T"; true; } || { echo "reopen #$T FAILED"; echo "exit=1 decide $T"; exit 1; }
fi
# A pc:* ticket runs on the PC's open-games daemon (Kevin 2026-11-22): its rework goes there, never agent:rework. DRY=1 prints only.
if [ "$R" = its-everdred/open-games ] && gh issue view "$T" -R "$R" --json labels -q '.labels[].name' 2>/dev/null | grep -q '^pc:'; then
  [ -n "${DRY:-}" ] && { echo "DRY: comment #$T; $(DRY=1 "$D/pc-rework.sh" "$T" "x")"; echo "exit=0 decide $T"; exit 0; }
  gh issue comment "$T" -R "$R" --body "Executor decision (Kevin may overturn on the review page): $X" >/dev/null || { echo "exit=1 decide $T"; exit 1; }
  gh issue edit "$T" -R "$R" --remove-label pc:error >/dev/null 2>&1
  out=$("$D/pc-rework.sh" "$T" "Executor decision (Kevin may overturn): $X Carry it forward to the next rung.")
  echo "$out"; echo "exit=0 decide $T"; exit 0
fi
[ -n "${DRY:-}" ] && { [ -e "$D/.aiur-paused" ] && echo "DRY: comment #$T; relabel agent:rework|agent:todo (aiur paused)" || echo "DRY: comment #$T; aiur-main rework $T (NUC)"; echo "exit=0 decide $T"; exit 0; }
gh issue comment "$T" -R "$R" --body "Executor decision (Kevin may overturn on the review page): $X" >/dev/null || { echo "exit=1 decide $T"; exit 1; }
gh issue edit "$T" -R "$R" --remove-label agent:error >/dev/null 2>&1
# A delivered decision ends a hold:kevin-review wait; left on, og#1012 sat 23 h after Kevin answered (2026-12-05).
gh issue edit "$T" -R "$R" --remove-label hold:kevin-review >/dev/null 2>&1
# 2026-12-09: aiur daemons paused (flag executor/.aiur-paused): no aiur-main calls (each one waited out its timeout). The label
# and the comment above are the delivery; the Codex driver (codex-reconcile.sh) starts or resumes the worker from them.
if [ -e "$D/.aiur-paused" ]; then
  L=agent:rework; [ "$(gh pr list -R "$R" --state open --search "$T in:body" --json number -q length 2>/dev/null)" = "0" ] && [ -z "$(gh pr list -R "$R" --state open --limit 200 --json number,headRefName -q '.[]|select(.headRefName|test("^aiur/'"$T"'(-|$)"))|.number' 2>/dev/null)" ] && L=agent:todo
  gh issue edit "$T" -R "$R" --remove-label agent:ci-wait --remove-label agent:human-review --remove-label agent:ci-red $([ $L = agent:todo ] && echo --remove-label agent:rework) --add-label $L >/dev/null 2>&1 || { echo "exit=1 decide $T (relabel failed)"; exit 1; }
  echo "aiur paused: $L"; echo "exit=0 decide $T (aiur paused, $L)"; exit 0
fi
# Also message it: a running or resumed worker thread checks operator messages, not new issue comments, so a comment-only
# decision never reached #1451, which looped "awaiting #1663" into the no-op turn limit (2026-12-03). Best effort.
(cd "$C" && AIUR_CONTROL_RPC_TIMEOUT_SECONDS=90 timeout 100 aiur-main message "$T" "Executor decision (Kevin may overturn): $X" </dev/null >/dev/null 2>&1)
# c33 2026-12-05: match branches aiur/<n>-<suffix> too (og#1389's PR #1463 on aiur/1389-names-under-characters was missed).
# No open PR: requeue as agent:todo, never rework (a rework makes the worker hunt for a PR, and the daemon keeps a merged-PR
# ticket in human-review: og#1444 and core#1334, 2026-12-05 c32; aiur main has `rework` again since 05519ae49).
if [ "$(gh pr list -R "$R" --state open --search "$T in:body" --json number -q length 2>/dev/null)" = "0" ] && [ -z "$(gh pr list -R "$R" --state open --limit 200 --json number,headRefName -q '.[]|select(.headRefName|test("^aiur/'"$T"'(-|$)"))|.number' 2>/dev/null)" ]; then
  gh issue edit "$T" -R "$R" --remove-label agent:ci-wait --remove-label agent:human-review --remove-label agent:ci-red --remove-label agent:rework --add-label agent:todo >/dev/null 2>&1
  q=$(cd "$C" && AIUR_CONTROL_RPC_TIMEOUT_SECONDS=90 timeout 100 aiur-main --todo "$T" </dev/null 2>&1); echo "no open PR: agent:todo; $(echo "$q" | grep -E 'queued|in flight' | tail -1)"
  case "$q" in *'kept 1 in flight'*) (cd "$C" && timeout 100 "$D/retry.sh" resume "$T" 2>&1 | tail -1);; esac
  echo "exit=0 decide $T (todo, no PR)"; exit 0
fi
out=$(cd "$C" && "$D/retry.sh" rework "$T" --reason "Executor decision (Kevin may overturn): $X Carry it forward to the next rung.")
echo "$out"; echo "$out" | grep -qiE 'resumed|queued|recorded|reads the reason|decision=allow' && { echo "exit=0 decide $T"; exit 0; }
# Plain aiur main has no `rework` command (it was a pin-only commit, dropped 11-27): relabel to agent:rework and queue.
# The reason travels in the comment posted above, which the worker reads on its next turn.
if echo "$out" | grep -q 'Bare aiur'; then
  # A ticket with no open PR goes back as agent:todo: rework makes its worker hunt for a PR and the daemon keep it in
  # human-review (og#1444 sat awaiting-dispatch, waiting_state human-review, 2026-12-05 c32; gm skill rule, #1451 12-03).
  L=agent:rework; [ "$(gh pr list -R "$R" --state open --search "$T in:body" --json number -q length 2>/dev/null)" = "0" ] && [ -z "$(gh pr list -R "$R" --state open --limit 200 --json number,headRefName -q '.[]|select(.headRefName|test("^aiur/'"$T"'(-|$)"))|.number' 2>/dev/null)" ] && L=agent:todo
  gh issue edit "$T" -R "$R" --remove-label agent:ci-wait --remove-label agent:human-review --remove-label agent:ci-red $([ $L = agent:todo ] && echo --remove-label agent:rework) --add-label $L >/dev/null 2>&1
  q=$(cd "$C" && AIUR_CONTROL_RPC_TIMEOUT_SECONDS=90 timeout 100 aiur-main --todo "$T" </dev/null 2>&1); echo "fallback: $(echo "$q" | grep -E 'queued|in flight|decision=' | tail -1)"
  # --todo keeps a held claim ("kept 1 in flight": a human-review or paused worker); resume gives it the turn that reads the comment (#1087, 2026-11-28).
  case "$q" in *'kept 1 in flight'*) (cd "$C" && timeout 100 "$D/retry.sh" resume "$T" 2>&1 | tail -1);; esac
  echo "$q" | grep -qE 'queued [0-9]|in flight|dispatch authorization decision=allow' && { echo "exit=0 decide $T (relabel fallback)"; exit 0; }
fi
echo "exit=1 decide $T"; exit 1

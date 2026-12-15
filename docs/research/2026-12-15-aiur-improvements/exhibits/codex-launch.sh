#!/usr/bin/env bash
# codex-launch.sh [--dry-run] [--resume] [--note TEXT] [--no-prepare] [--force] <og|core> <ticket>
# Codex driver launcher (2026-12-09, aiur paused; design: docs/research/2026-12-09-codex-driver/plan.md). Starts one
# Codex worker on a ticket with what an aiur worker gets: the workspace (prepare-workspace.sh), the assembled first
# prompt (codex-driver/codex-prompt.py: shared instructions, full mapped skills with a loud size cap, prompt.md,
# comments), the gamebuilder CODEX_HOME and the repo's writable roots. Runs `codex exec --json` as a transient
# systemd user service in ogm-games.slice; state in ~/.local/state/ogm/codex-driver/<og|core>-<n>/ (thread, pid,
# unit, started_at, ended_at, exit, log, runs.tsv).
#   --resume      `codex exec resume <thread>` with the Executor comments since the last start (+ --note TEXT)
#   --no-prepare  skip prepare-workspace.sh (the workspace must exist)
#   --force       launch even with agent:paused, hold:*, pc:* or a closed issue
# Refuses when Codex is at or over 98 % of its weekly window unless CODEX_ALLOW_OVER=1 (prepaid credits: only on
# Kevin's own say-so). Exit 2 usage, 3 refused (running, held, usage), 4/5 prompt (skills cap, missing skill),
# 6 workspace, 7 start failed. Last line: `exit=<n> codex-launch <kind> <ticket>`.
set -uo pipefail
D=$(dirname "$(readlink -f "$0")"); CD=$D/codex-driver
dry=0 resume=0 note="" prep=1 force=0
while [ $# -gt 0 ]; do case $1 in
  --dry-run) dry=1;; --resume) resume=1;; --note) note=$2; shift;; --no-prepare) prep=0;; --force) force=1;;
  -*) echo "unknown option $1" >&2; exit 2;; *) break;; esac; shift; done
kind=${1:-} n=${2:-}
case $kind in
  og)   repo=its-everdred/open-games;      R=$HOME/games/open-games ;;
  core) repo=its-everdred/open-game-maker; R=$HOME/games/open-game-maker-2000 ;;
  *) sed -n '2,15p' "$0" >&2; exit 2 ;;
esac
[[ $n =~ ^[1-9][0-9]*$ ]] || { echo "bad ticket: $n" >&2; exit 2; }
W=$HOME/.aiur/w/$repo/$n SD=$HOME/.local/state/ogm/codex-driver/$kind-$n
export CODEX_HOME=$HOME/.aiur/accounts/codex/gamebuilder
done_() { echo "exit=$1 codex-launch $kind $n${2:+ ($2)}"; exit "$1"; }
[ $dry = 1 ] || mkdir -p "$SD"

# 1. One worker per ticket.
if [ -s "$SD/unit" ] && systemctl --user is-active -q "$(cat "$SD/unit")"; then
  echo "refuse: $(cat "$SD/unit") is still running (pid $(cat "$SD/pid" 2>/dev/null))"; done_ 3 running; fi

# 2. Holds: agent:paused / hold:* / pc:* / closed freeze a ticket, as in host-steps and og-batch.
info=$(gh issue view "$n" -R "$repo" --json state,labels -q '"\(.state) \([.labels[].name]|join(" "))"') || done_ 2 "issue not found"
held=$(tr ' ' '\n' <<<"$info" | grep -E '^(agent:paused|hold:.*|pc:.*|CLOSED)$' | tr '\n' ' ')
if [ -n "$held" ]; then
  if [ $force = 1 ]; then echo "warn: held ($held), --force given"
  elif [ $dry = 1 ]; then echo "DRY: would refuse: held ($held); --force overrides"
  else echo "refuse: held ($held); --force overrides"; done_ 3 held; fi
fi

# 3. Usage gate (R6): Codex's own weekly meter.
u=$("$CD/codex-usage.sh" "$CODEX_HOME"); urc=$?; echo "$u"
if [ $urc != 0 ]; then
  if [ "${CODEX_ALLOW_OVER:-}" = 1 ]; then
    echo "OVER LIMIT: CODEX_ALLOW_OVER=1, launching past the weekly limit (prepaid credits): $u"
    [ $dry = 1 ] || echo "$(date -u +%FT%TZ) $kind#$n OVER LIMIT launch (CODEX_ALLOW_OVER=1): $u" >> "$SD/over-limit.log"
  elif [ $dry = 1 ]; then echo "DRY: would refuse: Codex at or over the weekly limit; CODEX_ALLOW_OVER=1 overrides (Kevin's call only)"
  else echo "refuse: Codex at or over the weekly limit (CODEX_ALLOW_OVER=1 overrides, Kevin's call only)"; done_ 3 usage; fi
fi

# 4. Workspace.
if [ $prep = 1 ]; then
  if [ $dry = 1 ]; then "$D/prepare-workspace.sh" --dry-run "$kind" "$n" | sed 's/^/  /'
  else "$D/prepare-workspace.sh" "$kind" "$n" | tee "$SD/prepare.log" | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || done_ 6 prepare-workspace; fi
fi
[ -d "$W/.git" ] || { [ $dry = 1 ] && { echo "DRY: no workspace yet, so no prompt or command preview; run prepare-workspace.sh first"; done_ 0; }; done_ 6 "no workspace $W"; }

# 5. Prompt.
rid=$(date -u +%Y%m%dT%H%M%SZ); P=$SD/prompt-$rid.md; [ $dry = 1 ] && P=$(mktemp --suffix=.md)
if [ $resume = 1 ]; then
  [ -s "$SD/thread" ] || done_ 2 "no thread to resume in $SD/thread"
  "$CD/codex-prompt.py" "$kind" "$n" "$W" --resume --since "$(cat "$SD/started_at" 2>/dev/null)" --note "$note" > "$P" || done_ $? prompt
else
  "$CD/codex-prompt.py" "$kind" "$n" "$W" > "$P"; rc=$?; [ $rc = 0 ] || done_ $rc prompt
fi

# 6. Command: sandbox = the repo's .aiur/config turn_sandbox_policy plus the roots aiur adds itself
#    (codex_sandbox_policy.ex:300-335): the workspace's .git/.agents/.codex and aiur's per-repo caches, when present.
mapfile -t roots < <(python3 -c 'import sys,yaml; d=yaml.safe_load(open(sys.argv[1])); print("\n".join(d["agent"]["codex"]["turn_sandbox_policy"]["writableRoots"]))' "$R/.aiur/config")
for r in "$W/.git" "$W/.agents" "$W/.codex" "$HOME/.aiur/repo/$repo/.aiur-hex" "$HOME/.aiur/repo/$repo/.aiur-mix" "$HOME/.aiur/repo/$repo/.aiur-npm-cache"; do roots+=("$r"); done
ex=(); for r in "${roots[@]}"; do [ -e "$r" ] && ex+=("$r"); done
eff=$(tr ' ' '\n' <<<"$info" | sed -n 's/^model:\(minimal\|low\|medium\|high\|xhigh\)$/\1/p' | head -1)   # a model:<effort> label wins, as in aiur
[ -n "$eff" ] && eff=   # Kevin 2026-12-11 ~9:20am PT: every Codex worker runs at max effort; config.toml (max) wins over lower model:<effort> labels
common=(-c 'approval_policy="never"' -c 'sandbox_workspace_write.network_access=true' --json -o "$SD/last-message.md")
[ -n "$eff" ] && common+=(-c "model_reasoning_effort=\"$eff\"")
# Kevin 2026-12-11: implementing finished Claude Design work = Codex Sol at ultra, cloning the design exactly (role:ui/role:design tickets, or CODEX_MODEL/CODEX_EFFORT)
if [ -n "${CODEX_MODEL:-}" ] || grep -qE "(^| )role:(ui|design)( |$)" <<<"$info"; then common+=(-c "model=\"${CODEX_MODEL:-gpt-6.2-sol}\"" -c "model_reasoning_effort=\"${CODEX_EFFORT:-ultra}\""); eff=${CODEX_EFFORT:-ultra}; fi
codex=$(command -v codex) || done_ 7 "codex not on PATH"
if [ $resume = 1 ]; then
  toml=$(printf '"%s",' "${ex[@]}"); toml="[${toml%,}]"
  cmd=("$codex" exec resume "$(cat "$SD/thread")" -c 'sandbox_mode="workspace-write"' -c "sandbox_workspace_write.writable_roots=$toml" "${common[@]}" -)
else
  cmd=("$codex" exec -C "$W" -s workspace-write); for r in "${ex[@]}"; do cmd+=(--add-dir "$r"); done; cmd+=("${common[@]}" -)
fi
unit=codex-$kind-$n-$rid
envs=(-E "PATH=$PATH" -E "HOME=$HOME" -E "CODEX_HOME=$CODEX_HOME" -E "TMPDIR=$W/.aiur-runtime/tmp" -E "TMP=$W/.aiur-runtime/tmp"
      -E "TEMP=$W/.aiur-runtime/tmp" -E AIUR_BASE_BRANCH=main -E "AIUR_AGENT_WORKSPACE=$W" -E "MISE_TRUSTED_CONFIG_PATHS=$W")
run=(systemd-run --user --collect --unit="$unit" --slice=ogm-games.slice -p MemoryHigh=4G -p MemoryMax=5G -p MemorySwapMax=1G -p OOMPolicy=continue -p "WorkingDirectory=$W" "${envs[@]}"
     "$CD/codex-run.sh" "$SD" "$rid" "$P" --)
echo "mode=$([ $resume = 1 ] && echo "resume thread $(cat "$SD/thread")" || echo cold) effort=${eff:-config.toml} prompt=$(wc -c < "$P") B workspace=$W"
echo "command: $(printf '%q ' "${run[@]}" "${cmd[@]}")"
if [ $dry = 1 ]; then rm -f "$P"; echo "DRY: would set agent:in-progress (−todo −rework) on $repo#$n and start unit $unit"; done_ 0 dry-run; fi

# 7. Start, label, and wait for the thread id.
mkdir -p "$W/.aiur-runtime/tmp"
echo "$unit" > "$SD/unit"; echo "$([ $resume = 1 ] && echo resume || echo cold)" > "$SD/mode"; echo "$P" > "$SD/prompt"
"${run[@]}" "${cmd[@]}" || done_ 7 "systemd-run failed"
gh issue edit "$n" -R "$repo" --add-label agent:in-progress --remove-label agent:todo --remove-label agent:rework >/dev/null || echo "warn: label edit failed"
for i in $(seq 1 24); do
  [ "$(cat "$SD/thread.run" 2>/dev/null)" = "$rid" ] && break
  systemctl --user is-active -q "$unit" || break; sleep 5; done
if [ "$(cat "$SD/thread.run" 2>/dev/null)" = "$rid" ]; then echo "started unit=$unit pid=$(cat "$SD/pid" 2>/dev/null) thread=$(cat "$SD/thread")"; done_ 0
elif systemctl --user is-active -q "$unit"; then echo "started unit=$unit pid=$(cat "$SD/pid" 2>/dev/null) thread=(not yet in $SD/log)"; done_ 0
else echo "worker exited before a thread started: exit=$(cat "$SD/exit" 2>/dev/null); stderr:"; tail -5 "$SD/run-$rid.err" 2>/dev/null; done_ 7 "exited at start"; fi

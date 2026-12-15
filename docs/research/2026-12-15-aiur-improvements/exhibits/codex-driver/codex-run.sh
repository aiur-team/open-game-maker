#!/usr/bin/env bash
# codex-run.sh <state-dir> <run-id> <prompt-file> -- <codex command…>: the body of one driver run, started by
# codex-launch.sh as a transient systemd user service in ogm-games.slice. Feeds the prompt on stdin, writes the JSONL
# event log, picks the thread id out of it, and records start/end/exit for the reconciler and the timing baseline (R8).
SD=$1 RID=$2 PROMPT=$3; shift 4
unset OPENAI_API_KEY ANTHROPIC_API_KEY OPENROUTER_API_KEY GH_TOKEN GITHUB_TOKEN ERL_AFLAGS ERL_FLAGS RELEASE_NODE RELEASE_COOKIE
LOG=$SD/run-$RID.jsonl ERR=$SD/run-$RID.err
echo $$ > "$SD/pid"; date -u +%FT%TZ > "$SD/started_at"; rm -f "$SD/ended_at" "$SD/exit"
ln -sfn "run-$RID.jsonl" "$SD/log"
( while sleep 5; do [ -s "$SD/thread" ] && [ "$(cat "$SD/thread.run" 2>/dev/null)" = "$RID" ] && break
    t=$(grep -m1 -aoE '"thread_id":"[^"]+"' "$LOG" 2>/dev/null | cut -d'"' -f4); [ -n "$t" ] && { echo "$t" > "$SD/thread"; echo "$RID" > "$SD/thread.run"; break; }
  done ) &
watch=$!
"$@" < "$PROMPT" > "$LOG" 2> "$ERR"; rc=$?
kill $watch 2>/dev/null
t=$(grep -m1 -aoE '"thread_id":"[^"]+"' "$LOG" | cut -d'"' -f4); [ -n "$t" ] && { echo "$t" > "$SD/thread"; echo "$RID" > "$SD/thread.run"; }
end=$(date -u +%FT%TZ); echo "$end" > "$SD/ended_at"; echo $rc > "$SD/exit"
printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$RID" "$(cat "$SD/mode" 2>/dev/null)" "$(cat "$SD/started_at")" "$end" "$rc" "$(cat "$SD/thread" 2>/dev/null)" >> "$SD/runs.tsv"
exit $rc

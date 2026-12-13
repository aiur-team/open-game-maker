#!/usr/bin/env bash
stack_rollback(){
  local have=$1 want=$2 attn; attn=$(cat "$E/.attention-file" 2>/dev/null || echo "$E/attention.log")
  echo "$want" > "$E/.stack-bad.tmp" && mv "$E/.stack-bad.tmp" "$E/.stack-bad"
  log "ogm: ${want:0:9} failed the post-deploy stack check; rolling back to ${have:0:9}"
  if git -C "$STACK" checkout -q --detach "$have" && (cd "$STACK" && pnpm install --frozen-lockfile > "$HOME/ogm-stack.install.log" 2>&1 && pnpm -r --filter "./packages/**" --filter "./services/**" --filter "!@ogm/voice-host" build > "$HOME/ogm-stack.build.log" 2>&1); then
    "$E/prune-stale-dist.sh" "$STACK" >> "$LOG" 2>&1; restart_services
    if [ ! -x "$STACK/ops/bin/ogm-stack-check" ] || "$STACK/ops/bin/ogm-stack-check" >> "$LOG" 2>&1; then
      log "ogm: services rolled back to ${have:0:9}"
      echo "$(date -u +%FT%TZ) stack: ${want:0:9} failed its post-deploy check; services rolled back to ${have:0:9} (executor/auto-update.log)" >> "$attn"
      return 0
    fi
  fi
  log "ogm: rollback to ${have:0:9} FAILED"
  echo "$(date -u +%FT%TZ) stack: P0 ${want:0:9} failed its post-deploy check and the rollback to ${have:0:9} failed too (executor/auto-update.log)" >> "$attn"
  return 1
}

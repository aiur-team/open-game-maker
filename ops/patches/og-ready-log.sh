#!/usr/bin/env bash
# Merge-lock wait log for core #2076. host-steps.sh and og-batch.sh call this beside themselves:
#   og-ready-log.sh ready <pr> <head sha>           host-steps: each pass, for each non-draft PR at an untested head
#   og-ready-log.sh batch-start <batch id> <pr>...  og-batch: right after it takes .og-merge.lock
# Appends one line per event to og-ready.log (or $OG_READY_LOG):
#   <iso> ready <pr> <head>
#   <iso> batch-start <batch id> <pr> <pr>...
# A repeat "ready" for the same PR and head writes nothing, so the first sighting is the ready time.
# scripts/meta/core-bump-metrics.py reads the log ([B5] game PR ready -> batch start).
# Each event is a single short >> append, so the two callers do not interleave within a line.
set -u
D=$(dirname "$(readlink -f "$0")")
LOG=${OG_READY_LOG:-$D/og-ready.log}
now=$(date -u +%FT%TZ)
num='^[0-9]+$'
case "${1:-}" in
  ready)
    [ $# = 3 ] && [[ $2 =~ $num ]] && [[ $3 =~ ^[0-9a-f]{7,40}$ ]] || { echo 'usage: og-ready-log.sh ready <pr> <head sha>' >&2; exit 2; }
    [ -f "$LOG" ] && grep -q " ready $2 $3\$" "$LOG" && exit 0
    echo "$now ready $2 $3" >> "$LOG"
    ;;
  batch-start)
    [ $# -ge 3 ] && [[ $2 =~ ^[0-9A-Za-z_-]+$ ]] || { echo 'usage: og-ready-log.sh batch-start <batch id> <pr>...' >&2; exit 2; }
    id=$2; shift 2
    for p in "$@"; do [[ $p =~ $num ]] || { echo "og-ready-log: bad PR number: $p" >&2; exit 2; }; done
    echo "$now batch-start $id $*" >> "$LOG"
    ;;
  *) echo 'usage: og-ready-log.sh ready <pr> <head sha> | batch-start <batch id> <pr>...' >&2; exit 2 ;;
esac

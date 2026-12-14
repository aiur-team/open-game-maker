#!/usr/bin/env bash
# core #2076: og-ready-log.sh writes the ready / batch-start log, and core-bump-metrics.py reads it as [B5].
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/og-ready-log.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
export OG_READY_LOG=$tmp/og-ready.log
log() { "$root/ops/patches/og-ready-log.sh" "$@"; }
fail() { echo "og-ready-log: $*" >&2; cat "$OG_READY_LOG" >&2 || true; exit 1; }

log ready 1010 0123abc
log ready 101 0123abc
log ready 101 0123abc
log ready 102 4567def
log batch-start 20261208T103000Z 101 102
log ready 101 89abcde
[ "$(grep -c ' ready 101 0123abc$' "$OG_READY_LOG")" = 1 ] || fail 'repeat ready for the same head was logged twice'
[ "$(grep -c ' ready ' "$OG_READY_LOG")" = 4 ] || fail 'expected four distinct ready lines'
grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z batch-start 20261208T103000Z 101 102$' "$OG_READY_LOG" || fail 'batch-start line'
for bad in 'ready 101' 'ready x1 0123abc' 'ready 101 nothex!' 'batch-start id' 'batch-start id 1x' 'bogus'; do
  # shellcheck disable=SC2086
  if log $bad 2>/dev/null; then fail "accepted bad input: $bad"; fi
done
[ "$(wc -l < "$OG_READY_LOG")" = 5 ] || fail 'bad input wrote a line'

# The parser reads what the helper wrote: 101 and 102 pair with the batch; 1010 and 101's new head still wait.
python3 -I -c '
import importlib.util, sys
spec = importlib.util.spec_from_file_location("m", sys.argv[1]); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
waits, pending = m.ready_to_batch(sys.argv[2], m.ts("2000-01-01T00:00Z"), m.ts("2100-01-01T00:00Z"))
assert len(waits) == 2 and all(0 <= w < 5 for w in waits), waits
assert pending == [101, 1010], pending
' "$root/scripts/meta/core-bump-metrics.py" "$OG_READY_LOG" || fail 'parser does not read the helper log'

python3 "$root/scripts/meta/test_core_bump_metrics.py" -q

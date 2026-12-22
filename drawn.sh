#!/bin/bash
# Is the box always drawn after it grew? The same state ten times on both builds.
. /home/user/wt/out/3791b/env.sh
echo "== drawn $(date -u +%H:%M:%SZ)"
for kind in "$@"; do $L/walk.sh $L/dist-$kind $L/drawn-$kind drawn > $L/drawn-$kind.log 2>&1; echo "$kind: $(grep -E "^drawn|[0-9]+ (passed|failed)|EADDRINUSE|Error:" $L/drawn-$kind.log | tr '\n' ' ' | cut -c1-600)"; done
echo "== end $(date -u +%H:%M:%SZ)"

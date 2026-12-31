#!/bin/bash
# loop.sh <minutes> <copies>: the whole chat test file, over and over; old and new browser start take turns
probe=$(cd "$(dirname "$0")" && pwd); cd "$probe/.." || exit 1
sed -i 's/^prlimit --pid/[ -n "$PROBE_OLD" ] || prlimit --pid/' packages/gm-verify/dist/browser-scope.js
grep -n 'PROBE_OLD' packages/gm-verify/dist/browser-scope.js || exit 1
out=${RUNNER_TEMP:-/tmp}/close-probe; mkdir -p "$out"/{old,new}; end=$((SECONDS + $1 * 60))
echo "core limit soft $(ulimit -Sc) hard $(ulimit -Hc), pattern $(cat /proc/sys/kernel/core_pattern)"
cd packages/gm-cli || exit 1
for c in $(seq "$2"); do (
  r=0
  while [ $SECONDS -lt $end ]; do
    r=$((r + 1)); v=new; old=; if (((r + c) % 2)); then v=old; old=1; fi
    log=$out/$v/run-$c-$r.log; : > "$log"
    node "$probe/close-watch.mjs" "$log" "$out/$v" & w=$!
    PROBE_OLD=$old DEBUG=pw:browser pnpm exec vitest run --config vitest.browser.config.ts test/qa-chat-e2e.browser.test.ts >> "$log" 2>&1
    echo "$v copy $c run $r exit $? hook timeouts $(grep -c 'Hook timed out' "$log")" | tee -a "$out/$v/results.txt"
    sleep 1; pkill -P $w; kill $w
  done
) & done; wait
for v in old new; do
  echo "RESULT $v: runs $(wc -l < "$out/$v/results.txt"), failed $(grep -vc 'exit 0 ' "$out/$v/results.txt"), closes over 3 s $(find "$out/$v" -name 'hang-*' | wc -l), longest closes (ms) $(sort -rn "$out/$v/closes.txt" | head -4 | xargs)"
done
echo "CRASHES"; sudo coredumpctl list --no-pager | awk '{print $8, $9, $10, $11}' | sort | uniq -c
sudo coredumpctl info --no-pager COREDUMP_COMM=WPEWebProcess | grep -A16 'Stack trace of thread' | head -90

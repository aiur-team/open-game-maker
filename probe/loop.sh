#!/bin/bash
# loop.sh <minutes> <copies>: the whole chat test file, over and over
probe=$(cd "$(dirname "$0")" && pwd); cd "${ROOT:-$probe/..}" || exit 1
out=${RUNNER_TEMP:-/tmp}/close-probe; mkdir -p "$out"; end=$((SECONDS + $1 * 60))
cd packages/gm-cli || exit 1
for c in $(seq "$2"); do (
  r=0
  while [ $SECONDS -lt $end ]; do
    r=$((r + 1)); log=$out/run-$c-$r.log; : > "$log"
    node "$probe/close-watch.mjs" "$log" "$out" & w=$!
    DEBUG=pw:browser pnpm exec vitest run --config vitest.browser.config.ts test/qa-chat-e2e.browser.test.ts >> "$log" 2>&1
    echo "copy $c run $r exit $? hook timeouts $(grep -c 'Hook timed out' "$log")" | tee -a "$out/results.txt"
    sleep 1; pkill -P $w; kill $w
  done
) & done; wait
echo "runs $(wc -l < "$out/results.txt"), failed $(grep -vc 'exit 0 ' "$out/results.txt"), closes over 3 s $(find "$out" -name 'hang-*' | wc -l)"
echo "longest closes (ms): $(sort -rn "$out/closes.txt" | head -5 | xargs)"

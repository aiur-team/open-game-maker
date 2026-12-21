#!/usr/bin/env bash
set -euo pipefail
repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
source "$repo/ops/test/lib.sh"
scratch=$(mktemp -d)
server=
sweep=
cleanup() {
  touch "$scratch/release"
  [[ -z $sweep ]] || wait "$sweep" 2>/dev/null || true
  [[ -z $server ]] || kill "$server" 2>/dev/null || true
  rm -rf "$scratch"
}
trap cleanup EXIT
unset OGM_API_PORT OGM_INTERNAL_TOKEN
export OGM_GAME_RELEASE_CHECK=true
export STATE=$scratch OGM_ENV_DIR=$scratch/env OGM_QA_ROOT=$scratch/qa OGM_QA_GAME_PLAY=$scratch/play
mkdir -p "$OGM_ENV_DIR"
cat > "$scratch/server.cjs" <<'JS'
const http = require('node:http');
const { appendFileSync, writeFileSync } = require('node:fs');
const state = process.env.STATE;
const build = (id, reviewNeedsPost = false) => ({ gameId: id, slug: id, buildId: 'b1', gitSha: 'a'.repeat(40), reviewNeedsPlay: !reviewNeedsPost, reviewNeedsPost });
const server = http.createServer((req, res) => {
  if (req.headers['x-ogm-internal'] !== 'test-only') { res.writeHead(401).end(); return; }
  if (req.url === '/internal/operator/release-checks') {
    res.end(JSON.stringify({ enabled: true, artifactReleaseGate: true,
      live: ['first','second','third'].map(id => build(id)),
      skipped: ['post-fail','post-ok'].map(id => build(id, true)), candidates: [], rejected: [] }));
    return;
  }
  const id = req.url.split('/')[4];
  if (req.method !== 'POST' || !['post-fail', 'post-ok'].includes(id)) { res.writeHead(404).end(); return; }
  appendFileSync(state + '/posts', `${id}\n`);
  if (id === 'post-fail') { res.writeHead(503).end(); return; }
  writeFileSync(state + '/posted', '');
  res.end('{}');
});
server.listen(0, '127.0.0.1', () => writeFileSync(state + '/port', String(server.address().port)));
JS
node "$scratch/server.cjs" &
server=$!
for _ in $(seq 1 100); do [[ -s $scratch/port ]] && break; sleep 0.02; done
printf 'OGM_API_PORT=%s\nOGM_INTERNAL_TOKEN=test-only\n' "$(cat "$scratch/port")" > "$OGM_ENV_DIR/api.env"
cat > "$scratch/play" <<'PLAY'
#!/usr/bin/env bash
set -eu
game=$2
[[ ${@: -1} == --held-review ]] || exit 64
printf '%s\n' "$game" >> "$STATE/plays"
touch "$STATE/$game-started"
if [[ $game == first || $game == second ]]; then
  # Hold both workers until the test observes the posts and a competing sweep returns.
  for _ in $(seq 1 600); do [[ -e $STATE/release ]] && break; sleep 0.05; done
  [[ -e $STATE/release ]] || exit 75
fi
[[ $game != first ]] || exit 75
exit 0
PLAY
chmod +x "$scratch/play"
check() { node "$repo/ops/bin/ogm-qa-release-check.ts" --repo "$repo" --review-sweep; }
check > "$scratch/log" 2>&1 &
sweep=$!
for _ in $(seq 1 300); do
  [[ -e $scratch/first-started && -e $scratch/second-started && -e $scratch/posted ]] && break
  sleep 0.05
done
[[ -e $scratch/first-started && -e $scratch/second-started ]] || fail 'two held plays must be in progress together'
[[ -e $scratch/posted ]] || fail 'a slow play or failed post must not block other stored-proof posts'
[[ ! -e $scratch/third-started ]] || fail 'held play concurrency exceeded two'
check
[[ ! -e $scratch/third-started ]] || fail 'overlapping sweep exceeded the play limit'
node "$repo/ops/bin/ogm-qa-release-check.ts" --repo "$repo" --sweep
[[ ! -e $scratch/third-started ]] || fail 'a release sweep exceeded the review play limit'
touch "$scratch/release"
rc=0
wait "$sweep" || rc=$?
sweep=
assert_eq 75 "$rc" 'an incomplete play and post remain retryable after other checks run'
assert_eq $'first\nsecond\nthird' "$(sort "$scratch/plays")" 'each eligible play was attempted once'
assert_eq $'post-fail\npost-ok' "$(sort "$scratch/posts")" 'each eligible post was attempted once'
check
assert_eq 3 "$(wc -l < "$scratch/plays")" 'all attempted plays have cooldowns'
assert_eq 2 "$(wc -l < "$scratch/posts")" 'all attempted posts have cooldowns'
echo 'qa-held-review: ok'

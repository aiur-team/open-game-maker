#!/usr/bin/env bash
# ogm-games-cdn-deploy (#3324) with the real wrangler against a stand-in for Cloudflare's API: refusals, the dry run, the
# first deploy, a repeated one, a red check before and after the switch, a new secret, rollback, and the domain.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
if [[ ! -x $root/services/games-cdn/node_modules/.bin/wrangler ]]; then
  echo 'games-cdn-deploy: ok (skipped: wrangler is not installed)'
  exit 0
fi

scratch=$(mktemp -d)
api_pid=
trap '[[ -z $api_pid ]] || kill "$api_pid"; rm -rf -- "$scratch"' EXIT
deploy=$root/ops/bin/ogm-games-cdn-deploy
export HOME=$scratch/home OGM_ENV_DIR=$scratch/env OGM_QA_ROOT=$scratch/qa OGM_REPO=$scratch/stack TMPDIR=$scratch/tmp
export OGM_GAMES_CDN_DEPLOY_STATE=$scratch/state OGM_WORKERS_TOKEN_FILE=$scratch/workers.token T=$scratch
export OGM_GAMES_UPLOAD_CMD=$scratch/list-games OGM_GAMES_CDN_PUBLIC_WAIT_SEC=0
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
mkdir -p "$HOME" "$OGM_ENV_DIR" "$TMPDIR"

# Two commits on main and one beside it. The Worker is the real one; its check is a stand-in that fails at $T/red.
seed=$scratch/seed
git init --quiet --bare -b main "$scratch/origin.git"
git init --quiet -b main "$seed"
mkdir -p "$seed/services/games-cdn/tools"
cp -r "$root/services/games-cdn/"{src,wrangler.toml} "$seed/services/games-cdn/"
mkdir -p "$seed/services/games-host/src"
cp "$root/services/games-host/src/"{frame-observer,audio-output,entry-audio}.ts "$seed/services/games-host/src/"
cat > "$seed/services/games-cdn/tools/check-worker.mjs" << 'STUB'
import { appendFileSync, readFileSync } from 'node:fs';
const { T, PLAY_TOKEN_SECRET: secret, APP_ORIGIN: app } = process.env;
const [origin, ...games] = process.argv.slice(2);
appendFileSync(`${T}/checks`, `${origin.replace(/^(https:..)[0-9a-f]{8}-/u, '$1VERSION-').replace(/:\d+$/u, '')} ${secret === 's'.repeat(40) ? 'secret' : 'new secret'} ${app} ${games}\n`);
const red = readFileSync(`${T}/red`, 'utf8');
console.log(red && origin.includes(red) ? 'FAIL red' : 'PASS');
process.exitCode = red && origin.includes(red) ? 1 : 0;
STUB
printf 'node_modules\n' > "$seed/.gitignore"
shas=()
for n in 1 2; do
  echo "// $n" >> "$seed/services/games-cdn/src/index.ts"
  git -C "$seed" add -A
  git -C "$seed" commit --quiet -m "$n"
  shas+=("$(git -C "$seed" rev-parse HEAD)")
done
read -r sha1 sha2 <<< "${shas[*]}"
git -C "$seed" push --quiet "$scratch/origin.git" main
git clone --quiet "$scratch/origin.git" "$OGM_REPO"
ln -s "$root/services/games-cdn/node_modules" "$OGM_REPO/services/games-cdn/node_modules"
git -C "$seed" commit --quiet --allow-empty -m side
side=$(git -C "$seed" rev-parse HEAD)
for sha in "$sha1" "$sha2"; do
  mkdir -p "$OGM_QA_ROOT/mvp/${sha:0:12}"
  printf 'Preview `%s`, checks from `x`.\n\n- pass qa-session: -\n' "$sha" > "$OGM_QA_ROOT/mvp/${sha:0:12}/report.md"
done
printf '#!/usr/bin/env bash\necho "$*" >> "$T/asked"\ncat "$T/games"\n' > "$scratch/list-games"
chmod +x "$scratch/list-games"
printf 'would upload live blobs g1/b1\nskipped live fork g2/b2: a fork of another build\nwould upload live cellar g3/b3\n' > "$scratch/games"
: > "$scratch/red"

run() {
  : > "$scratch/checks"
  set +e
  "$deploy" "$@" > "$scratch/out" 2>&1
  code=$?
  set -e
}
expect() { assert_eq "$1" "$code" "$2: $(cat "$scratch/out")"; }
# account <name>: a new, empty Cloudflare account.
account() {
  [[ -z $api_pid ]] || kill "$api_pid"
  state=$scratch/$1.json
  node "$test_dir/fixtures/fake-cloudflare.mjs" "$state" > "$scratch/$1.out" &
  api_pid=$!
  for _ in {1..50}; do [[ -s $scratch/$1.out ]] && break; sleep 0.1; done
  CLOUDFLARE_API_BASE_URL=$(cat "$scratch/$1.out")
  export CLOUDFLARE_API_BASE_URL
}
account api
api() { jq -r "$1" "$state"; }
live() { api '.versions[.live].tag'; }

# Refused before anything is sent.
run nonsense
expect 64 'a wrong argument'
run domain games
expect 64 'not a full host name'
echo 'OGM_PUBLIC_APP_ORIGIN=https://app.prod.example' > "$OGM_ENV_DIR/web.env"
run "$sha1"
expect 65 'no token'
# The token file can be a link; who may read the file it leads to is what counts.
ln -s "$scratch/token-elsewhere" "$OGM_WORKERS_TOKEN_FILE"
printf 'token-abc\n' > "$OGM_WORKERS_TOKEN_FILE"
chmod 600 "$OGM_WORKERS_TOKEN_FILE"
echo 'OGM_CLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef' >> "$OGM_ENV_DIR/web.env"
printf 'OGM_ASSET_CDN_R2_BUCKET=prod-assets\nOGM_PLAY_TOKEN_SECRET=short\n' > "$OGM_ENV_DIR/api.env"
run "$sha1"
expect 65 'a short secret'
secret=$(printf 's%.0s' {1..40})
printf 'OGM_ASSET_CDN_R2_BUCKET=prod-assets\nOGM_PLAY_TOKEN_SECRET=%s\nOGM_STUDIO_API_URL=https://studio.example\n' "$secret" > "$OGM_ENV_DIR/api.env"
run "$side"
expect 3 'a SHA off main'
[[ ! -e $scratch/api.json ]] || fail 'a refused deploy called Cloudflare'

# The dry run needs no token: the real bundle in the local runtime.
OGM_WORKERS_TOKEN_FILE=$scratch/none run "$sha1" --dry-run
expect 0 'the dry run'
assert_eq 'https://127.0.0.1 secret https://app.prod.example ' "$(cat "$scratch/checks")" 'the dry run checks the local runtime'

echo "OGM_CLOUDFLARE_ACCOUNT_ID=$(printf 'f%.0s' {1..32})" > "$scratch/nameless"
sed -i.bak "/ACCOUNT_ID/{r $scratch/nameless
d}" "$OGM_ENV_DIR/web.env"
run "$sha1"
expect 1 'an account that does not say its workers.dev name'
assert_not_grep 'uploaded' "$scratch/out"
mv "$OGM_ENV_DIR/web.env.bak" "$OGM_ENV_DIR/web.env"

# An admin paused Cloudflare on Admin > Resources: nothing is sent.
stops=$HOME/.local/share/ogm/cost-stops.json
mkdir -p "$(dirname "$stops")"
printf '{"stopped":["cloudflare"]}\n' > "$stops"
run "$sha1"
expect 3 'a paused Cloudflare'
assert_grep 'paused by an admin' "$scratch/out"
assert_not_grep 'uploaded 1' "$scratch/out"
printf '{"stopped":["netlify"]}\n' > "$stops"

# The first deploy creates the Worker, then checks the version on its own address with every live game, then switches.
run "$sha1"
expect 0 'the first deploy'
assert_eq 'https://VERSION-ogm-games-cdn.example.workers.dev secret https://app.prod.example g1/b1,g3/b3' \
  "$(cat "$scratch/checks")" 'the check before the switch'
[[ $(live) == "${sha1:0:12}-"* ]] || fail "live is $(live)"
assert_eq "https://app.prod.example https://*.example.workers.dev prod-assets $secret https://studio.example" \
  "$(api '.versions[.live].set | .APP_ORIGINS + " " + .BUCKET + " " + .PLAY_TOKEN_SECRET + " " + .STUDIO_API_ORIGIN')" 'what the version carries'
assert_grep 'no address for players yet' "$scratch/out"
assert_not_grep "$secret" "$scratch/out"
assert_not_grep 'token-abc' "$scratch/out"
assert_eq '--live --dry-run' "$(sort -u "$scratch/asked")" 'the deploy only lists games'
run rollback
expect 2 'nothing to go back to after the first deploy'
run "$sha1"
expect 0 'the same commit again'
assert_grep 'is already live' "$scratch/out"

# Its own address: never the app's, never one in use, and the same command again changes nothing.
run domain app.prod.example
expect 3 "the app's address"
run domain taken.prod.example
expect 1 'an address in use'
for _ in 1 2; do
  run domain games.prod.example
  expect 0 'the address'
done
assert_eq 'games.prod.example ogm-games-cdn' "$(api '.domains[] | .hostname + " " + .service')" 'one address'
run check
expect 0 'the check of the address'
assert_eq 'https://games.prod.example secret https://app.prod.example g1/b1,g3/b3' "$(cat "$scratch/checks")"

# A red check before the switch keeps the old version; one after it goes back without being asked.
before=$(live)
printf 'workers.dev' > "$scratch/red"
run "$sha2"
expect 1 'a red check before the switch'
assert_eq "$before" "$(live)" 'the old version stays'
printf 'games.prod.example' > "$scratch/red"
run "$sha2"
expect 1 'a red check after the switch'
assert_eq "$before" "$(live)" 'back on the old version'
: > "$scratch/red"
run "$sha2"
expect 0 'the next deploy'
[[ $(live) == "${sha2:0:12}-"* ]] || fail "live is $(live)"
assert_grep 'games.prod.example: PASS' "$scratch/out"

# A new secret is a new version of the same commit. Going back twice stays on the version before.
second=$(live)
sed -i 's/s\{40\}/n&/' "$OGM_ENV_DIR/api.env"
run "$sha2"
expect 0 'a new secret'
[[ $(live) == "${sha2:0:12}-"* && $(live) != "$second" ]] || fail 'the new secret did not go live'
for _ in 1 2; do
  run rollback
  expect 0 'the rollback'
  assert_eq "$second" "$(live)" 'back on the version before'
done
run domain off
expect 0 'the address off'
assert_eq '[]' "$(api '.domains | tostring')" 'no address left'

# A Worker somebody made by hand, with no test addresses: the deploy turns those on, keeps its other address, and never
# offers to go back to it.
account by-hand
script=$CLOUDFLARE_API_BASE_URL/accounts/0123456789abcdef0123456789abcdef/workers/scripts/ogm-games-cdn
curl -sf -X PUT "$script" -F 'metadata={"bindings":[]};type=application/json' > /dev/null
curl -sf -X POST "$script/subdomain" -d '{"enabled":true,"previews_enabled":false}' > /dev/null
run "$sha2"
expect 0 'a Worker made by hand'
[[ $(live) == "${sha2:0:12}-"* ]] || fail "live is $(live)"
assert_eq '{"enabled":true,"previews_enabled":true}' "$(api '.addresses | tostring')" 'its addresses'
run rollback
expect 2 'nothing to go back to after a Worker made by hand'
echo 'games-cdn-deploy: ok'

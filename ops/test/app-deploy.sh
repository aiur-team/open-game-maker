#!/usr/bin/env bash
# ogm-app-deploy (#3644) against a fake Cloudflare: the staging gate, upload, check, switch and rollback, a repeated run,
# and runs that stop half way. The last part runs the real wrangler against a local stand-in for Cloudflare's API.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
api_pid=
trap '[[ -z $api_pid ]] || kill "$api_pid"; rm -rf -- "$scratch"' EXIT
deploy=$root/ops/bin/ogm-app-deploy
export HOME=$scratch/home OGM_ENV_DIR=$scratch/env OGM_QA_ROOT=$scratch/qa OGM_REPO=$scratch/stack TMPDIR=$scratch/tmp
export OGM_APP_DEPLOY_STATE=$scratch/state OGM_RAILWAY_STATE=$scratch/railway OGM_WORKERS_TOKEN_FILE=$scratch/workers.token
export OGM_APP_PUBLIC_WAIT_SEC=1 OGM_APP_PUBLIC_POLL_SEC=0 T=$scratch
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
mkdir -p "$HOME" "$OGM_ENV_DIR" "$scratch/bin" "$TMPDIR" "$scratch/cf" "$OGM_RAILWAY_STATE"
# The one thing that is broken right now, by name; empty for none. The stand-ins below read it.
fault() { printf '%s' "$1" > "$scratch/fault"; }
fault ''
echo Netlify > "$scratch/public-server"

# A repository with four commits on main. Its build and its version check are stand-ins; the Worker is the real one.
seed=$scratch/seed
git init --quiet --bare -b main "$scratch/origin.git"
git init --quiet -b main "$seed"
mkdir -p "$seed/apps/web/tools" "$seed/services/app-worker/src"
cp "$root/services/app-worker/wrangler.toml" "$seed/services/app-worker/"
cp "$root/services/app-worker/src/"*.ts "$seed/services/app-worker/src/"
cat > "$seed/apps/web/tools/deploy.sh" << 'STUB'
#!/usr/bin/env bash
[[ $1 == --worker && $(cat "$T/fault") != build-fails ]] || exit 1
mkdir -p "$2"
printf 'app\n' > "$2/index.html"
printf '{"sha":"%s"}\n' "$(git -C "$(dirname -- "$0")" rev-parse HEAD)" > "$2/ogm-build.json"
STUB
cat > "$seed/apps/web/tools/check-app.mjs" << 'STUB'
import { appendFileSync, readFileSync } from 'node:fs';
const { T, OGM_QA_SESSION_COOKIE_NAME: name, OGM_QA_SESSION_COOKIE: value } = process.env;
appendFileSync(`${T}/calls`, `check ${process.argv.slice(2).join(' ')} ${name}=${value}\n`);
process.exit(readFileSync(`${T}/fault`, 'utf8') === 'check-red' ? 1 : 0);
STUB
cat > "$seed/apps/web/tools/load-check.sh" << 'STUB'
#!/usr/bin/env bash
printf 'start page of %s\n' "$(jq -r .sha "$1/ogm-build.json")" >> "$T/calls"
[[ $(cat "$T/fault") != start-page-red ]]
STUB
chmod +x "$seed/apps/web/tools/deploy.sh" "$seed/apps/web/tools/load-check.sh"
printf 'node_modules\n' > "$seed/.gitignore"
shas=()
for n in 1 2 3 4; do
  printf '%s\n' "$n" > "$seed/n.txt"
  git -C "$seed" add -A
  git -C "$seed" commit --quiet -m "$n"
  shas+=("$(git -C "$seed" rev-parse HEAD)")
done
read -r sha1 sha2 sha3 sha4 <<< "${shas[*]}"
git -C "$seed" push --quiet "$scratch/origin.git" main
git clone --quiet "$scratch/origin.git" "$OGM_REPO"
git -C "$seed" commit --quiet --allow-empty -m side
side=$(git -C "$seed" rev-parse HEAD)

cat > "$OGM_ENV_DIR/web.env" << 'ENV'
OGM_PUBLIC_APP_ORIGIN=https://app.prod.example
OGM_API_PROXY_ORIGIN=https://api.prod.example
ENV
printf 'OGM_QA_SESSION_COOKIE_NAME=ogm.session\nOGM_QA_SESSION_COOKIE=cookie-value-xyz\n' > "$OGM_ENV_DIR/railway-qa.env"

# The fake wrangler keeps Cloudflare's side in $T/cf: `live` names the live version, `v-<id>` holds a version's tag.
cat > "$scratch/bin/fake-wrangler" << 'FAKE'
#!/usr/bin/env bash
[[ $WRANGLER_SEND_METRICS == false ]] || exit 9
cf=$T/cf args=" $* " fault=$(cat "$T/fault")
printf 'wrangler %s\n' "${args%% --config*}" | sed -E "s#$T[^ ]*#PATH#g; s# +# #g; s# \$##" >> "$T/calls"
[[ $args == *' --dry-run '* || $1 == dev || $CLOUDFLARE_API_TOKEN == token-abc ]] || exit 9
new() { n=$(($(cat "$cf/n" 2> /dev/null || echo 0) + 1)); echo "$n" > "$cf/n"; id=version-$n; printf '%s' "$1" > "$cf/v-$id"; }
stop() { printf '' > "$T/fault"; kill -9 "$PPID"; }
case "$1 $2" in
  'deployments status')
    [[ $fault != cloudflare-down ]] || { echo 'ERROR fetch failed' >&2; exit 1; }
    [[ -e $cf/live ]] || { echo 'This Worker does not exist on your account. [code: 10007]' >&2; exit 1; }
    printf '{"versions":[{"version_id":"%s","percentage":100}]}\n' "$(cat "$cf/live")" ;;
  'versions view')
    printf '{"id":"%s","annotations":{"workers/tag":"%s"}}\n' "$3" "$(cat "$cf/v-$3")" ;;
  'versions upload')
    [[ $args != *' --dry-run '* ]] || exit 0
    [[ -e $cf/live && $fault != upload-fails ]] || exit 1
    tag=${args#* --tag }
    new "${tag%% *}"
    [[ $fault == no-address ]] || address=",\"preview_url\":\"https://$id.workers.example\""
    printf '{"type":"version-upload","version_id":"%s"%s}\n' "$id" "${address:-}" >> "$WRANGLER_OUTPUT_FILE_PATH" ;;
  'versions deploy')
    [[ $fault != stop-before-switch ]] || { stop; exit 1; }
    [[ $fault == switch-fails ]] || printf '%s' "${3%@100%}" > "$cf/live"
    [[ $fault != stop-after-switch ]] || stop ;;
  'deploy '*) new ''; printf '%s' "$id" > "$cf/live" ;;
  'dev '*) echo "$$" > "$T/dev-pid"; echo 'Ready on https://127.0.0.1:4321'; exec sleep 60 ;;
  *) exit 1 ;;
esac
FAKE
# `pnpm install` gives a checkout its wrangler: the fake one, or the real one in the last part.
cat > "$scratch/bin/pnpm" << 'FAKE'
#!/usr/bin/env bash
mkdir -p services/app-worker/node_modules/.bin
ln -sf "$T/bin/${WRANGLER:-fake-wrangler}" services/app-worker/node_modules/.bin/wrangler
FAKE
# The public address: Netlify's, or the Worker's with the live version's build.
cat > "$scratch/bin/curl" << 'FAKE'
#!/usr/bin/env bash
while (($#)); do [[ $1 == --dump-header ]] && head=$2; shift; done
printf 'HTTP/2 200\r\nserver: %s\r\n' "$(cat "$T/public-server")" > "$head"
if [[ $(cat "$T/fault") == public-stuck ]]; then echo '<!doctype html>'; exit; fi
git -C "$OGM_REPO" log -1 --format='{"sha":"%H"}' "$(cat "$T/cf/v-$(cat "$T/cf/live")")"
FAKE
chmod +x "$scratch/bin/"*
export PATH=$scratch/bin:$PATH
env -C "$OGM_REPO" pnpm install

run() {
  : > "$scratch/calls"
  set +e
  "$deploy" "$@" > "$scratch/out" 2>&1
  code=$?
  set -e
}
staged() {
  mkdir -p "$OGM_QA_ROOT/mvp/${1:0:12}"
  printf '# MVP preview check\n\nPreview `%s`, checks from `x`.\n\n- pass qa-session: -\n' "$1" > "$OGM_QA_ROOT/mvp/${1:0:12}/report.md"
}
live() { cat "$scratch/cf/v-$(cat "$scratch/cf/live")"; }
calls() { cat "$scratch/calls"; }
expect() { assert_eq "$1" "$code" "$2: $(cat "$scratch/out")"; }

# Refused before anything is built or sent: bad usage, no token or account, off main, not staged, API behind the app.
run nonsense
expect 64 'a wrong argument'
run rollback --dry-run
expect 64 'a wrong pair of arguments'
run "$sha1"
expect 65 'no token'
printf 'token-abc\n' > "$OGM_WORKERS_TOKEN_FILE"
chmod 644 "$OGM_WORKERS_TOKEN_FILE"
run "$sha1"
expect 65 'a token others can read'
chmod 600 "$OGM_WORKERS_TOKEN_FILE"
run "$sha1"
expect 65 'no account'
printf 'OGM_CLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef\n' >> "$OGM_ENV_DIR/web.env"
run "$side"
expect 3 'a SHA off main'
run "$sha2"
expect 3 'a SHA without a staging report'
staged "$sha2"
printf '%s\n' "$sha1" > "$OGM_RAILWAY_STATE/deployed"
run "$sha2"
expect 3 'an app newer than its API'
assert_grep 'run ogm-railway-deploy first' "$scratch/out"
assert_eq '' "$(calls)" 'a refused deploy calls nothing'
printf '%s\n' "$sha4" > "$OGM_RAILWAY_STATE/deployed"

# The dry run needs no token: it bundles the Worker and checks the build in the local runtime.
OGM_WORKERS_TOKEN_FILE=$scratch/none run "$sha2" --dry-run
expect 0 'the dry run'
assert_eq "start page of $sha2
wrangler versions upload --assets PATH --var API_ORIGIN:https://api.prod.example --dry-run --outdir PATH
wrangler dev --assets PATH --var API_ORIGIN:https://api.prod.example --ip 127.0.0.1 --port 0 --inspector-port 0 --local-protocol https --upstream-protocol https --persist-to PATH --show-interactive-dev-session=false
check https://127.0.0.1:4321 $sha2 ogm.session=cookie-value-xyz" "$(calls)" 'the dry run sends nothing'
[[ ! -e $scratch/cf/live ]] || fail 'the dry run changed Cloudflare'
if kill -0 "$(cat "$scratch/dev-pid")" 2> /dev/null; then fail 'the dry run left its runtime running'; fi
fault check-red
run "$sha2" --dry-run
expect 1 'a dry run of a build that does not work'

# An admin paused Cloudflare on Settings > Budget: nothing is built or sent.
fault ''
stops=$HOME/.local/share/ogm/cost-stops.json
mkdir -p "$(dirname "$stops")"
for written in '{"stopped":["cloudflare"]}' 'half a fi'; do
  printf '%s\n' "$written" > "$stops"
  run "$sha2"
  expect 3 'a paused Cloudflare'
  assert_grep 'paused by an admin' "$scratch/out"
  assert_eq 'wrangler deployments status --json' "$(calls)" 'a paused deploy only reads'
done
printf '{"stopped":["netlify"]}\n' > "$stops"

# A start page that never reports ready stops the first deploy before it creates anything.
fault start-page-red
run "$sha2"
expect 1 'a first deploy whose start page is not ready'
assert_eq "wrangler deployments status --json
start page of $sha2" "$(calls)" 'nothing is uploaded'

# The first deploy creates the Worker, then uploads, checks and switches like any other. Netlify still has the domain.
fault ''
run "$sha2"
expect 0 'the first deploy'
assert_eq "wrangler deployments status --json
start page of $sha2
wrangler deploy --assets PATH --var API_ORIGIN:https://api.prod.example --message create, from $sha2
wrangler versions upload --assets PATH --var API_ORIGIN:https://api.prod.example --tag ${sha2:0:12} --message main $sha2
check https://version-2.workers.example $sha2 ogm.session=cookie-value-xyz
wrangler deployments status --json
wrangler versions view version-1 --json
wrangler versions deploy version-2@100% --message main $sha2 -y
wrangler deployments status --json
wrangler versions view version-2 --json" "$(calls)" 'the check comes before the switch'
assert_grep 'app.prod.example is not on Cloudflare yet' "$scratch/out"
assert_not_grep 'cookie-value-xyz' "$scratch/out"
assert_not_grep 'token-abc' "$scratch/out"
assert_eq 'exit=0 app-deploy' "$(tail -n 1 "$scratch/out")"
run rollback
expect 2 'nothing to go back to after the first deploy'
assert_eq "${sha2:0:12}" "$(live)" 'the first version stays live'

# Again: nothing to do.
run "$sha2"
expect 0 'the same SHA again'
assert_grep 'is already live' "$scratch/out"
assert_not_grep 'upload' "$scratch/calls"

# A failed build, a start page that is not ready, a failed upload, a version without an address and a red check leave the old version live.
echo cloudflare > "$scratch/public-server"
staged "$sha3"
for broken in build-fails start-page-red upload-fails no-address check-red; do
  fault "$broken"
  run "$sha3"
  expect 1 "$broken"
  assert_not_grep 'versions deploy' "$scratch/calls"
  assert_eq "${sha2:0:12}" "$(live)" "$broken keeps the old version"
  [[ $broken != start-page-red ]] || assert_not_grep 'versions upload' "$scratch/calls"
done
# Cloudflare does not answer: stop. Never take that for a Worker that does not exist.
fault cloudflare-down
run "$sha3"
expect 2 'Cloudflare down'
assert_grep 'ERROR fetch failed' "$scratch/out"
assert_eq 'wrangler deployments status --json' "$(calls)" 'nothing is created while Cloudflare is down'

# Stopped before the switch: players keep the old version, and there is still nothing to go back to.
fault stop-before-switch
run "$sha3"
expect 137 'stopped before the switch'
assert_eq "${sha2:0:12}" "$(live)"
run rollback
expect 2 'nothing to go back to: the switch never happened'
# Run again: it goes through, and the public address shows the new build.
run "$sha3"
expect 0 'the repeated run'
assert_grep "app.prod.example shows ${sha3:0:12}" "$scratch/out"
assert_eq "${sha3:0:12}" "$(live)"

# One command goes back. A second one stays there.
run rollback
expect 0 'the rollback'
assert_eq "${sha2:0:12}" "$(live)" 'back on the version before'
run rollback
expect 0 'a second rollback'
assert_grep "already back on ${sha2:0:12}" "$scratch/out"
assert_eq "${sha2:0:12}" "$(live)" 'the second rollback changes nothing'

# Stopped right after the switch: the next run sees that it is live, and the way back is known.
fault stop-after-switch
run "$sha3"
expect 137 'stopped after the switch'
run "$sha3"
expect 0 'the run after it'
assert_grep 'is already live' "$scratch/out"
run rollback
expect 0 'the rollback after a stopped run'
assert_eq "${sha2:0:12}" "$(live)"

# Cloudflare does not confirm the switch.
staged "$sha4"
fault switch-fails
run "$sha4"
expect 2 'an unconfirmed switch'
assert_grep "reports version $(cat "$scratch/cf/live") (${sha2:0:12}) as live" "$scratch/out"

# The public address never shows the new build: go back without being asked.
fault public-stuck
run "$sha4"
expect 1 'a red public address'
assert_eq "${sha2:0:12}" "$(live)" 'back on the old version'
fault ''

# Two at once: the second is refused.
exec 7> "$OGM_APP_DEPLOY_STATE/.lock"
flock 7
run "$sha4"
expect 3 'a second deploy at the same time'
exec 7>&-

# The same command with the real wrangler, against a stand-in for Cloudflare's API: first deploy, next deploy, rollback.
real=$root/services/app-worker/node_modules/.bin/wrangler
if [[ ! -x $real ]]; then
  echo 'app-deploy: ok (the real wrangler is not installed, so its part was skipped)'
  exit 0
fi
node "$test_dir/fixtures/fake-cloudflare.mjs" "$scratch/api.json" > "$scratch/api.out" &
api_pid=$!
for _ in {1..50}; do
  [[ -s $scratch/api.out ]] && break
  sleep 0.1
done
CLOUDFLARE_API_BASE_URL=$(cat "$scratch/api.out")
export CLOUDFLARE_API_BASE_URL WRANGLER=real-wrangler OGM_APP_DEPLOY_STATE=$scratch/state-real
printf '#!/usr/bin/env bash\nexec %q "$@"\n' "$real" > "$scratch/bin/real-wrangler"
chmod +x "$scratch/bin/real-wrangler"
echo Netlify > "$scratch/public-server"
env -C "$OGM_REPO" pnpm install
api() { jq -r "$1" "$scratch/api.json"; }
run "$sha2" --dry-run
expect 0 'a dry run in the real local runtime'
for sha in "$sha2" "$sha3"; do
  run "$sha"
  expect 0 'a deploy with the real wrangler'
  assert_eq "${sha:0:12}" "$(api '.versions[.live].tag')" 'the new version is live'
done
assert_eq '' "$(git -C "$OGM_APP_DEPLOY_STATE/checkout" status --porcelain)" 'the build checkout stays clean for the next run'
assert_eq 'https://api.prod.example' "$(api '.versions[.live].api')" 'the version carries the API origin'
run rollback
expect 0 'a rollback with the real wrangler'
assert_eq "${sha2:0:12}" "$(api '.versions[.live].tag')" 'back on the version before'
# Workers Scripts, the token's permission for the account, covers every call. None of them is about a domain.
assert_eq '' "$(api '.calls[]' | grep -vE '^[A-Z]+ /accounts/0123456789abcdef0123456789abcdef/workers/(scripts|services|workers)/ogm-app(/|$)' || true)"
echo 'app-deploy: ok'

#!/usr/bin/env bash
# The Railway side of a deploy, on this machine (#3320, #3308): both images built from exactly the files `railway up`
# sends, started with exactly the variables ogm-railway-env sets, a database loaded with `ogm-db railway-load`, and a QA
# user let into a room over the two public ports. Docker stands in for Railway: its SSH relay, restart and private network.
# Prints what it proved, the upload and image sizes, and the memory both take. Uses the last commit, not local changes.
#
# usage: compose-test.sh [--env <file>] [--database <file>] [--then <command>]
#   --env       more lines for railway-api.env, such as the app's address
#   --database  load this database instead of an empty one
#   --then      run this while both services are up
#
# On the NUC run it in the heavy slice: systemd-run --user --scope --slice=ogm-heavy.slice ops/railway/compose-test.sh
# Needs docker with compose, and `pnpm install` plus the builds of @ogm/config and @ogm/db on the host.
set -euo pipefail

extra=/dev/null database='' then_run=''
while [[ $# -gt 0 ]]; do
  case ${1}:${2:+set} in
    --env:set) extra=$2 ;;
    --database:set) database=$2 ;;
    --then:set) then_run=$2 ;;
    *) sed -n '/^# usage:/,/^#$/s/^# //p' "${BASH_SOURCE[0]}" >&2; exit 64 ;;
  esac
  shift 2
done
dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(git -C "$dir" rev-parse --show-toplevel)
work=$(mktemp -d)
export OGM_RAILWAY_UPLOAD=$work/upload OGM_RAILWAY_VARS=$work/vars OGM_ENV_DIR=$work/env
export OGM_RAILWAY_TOKEN_FILE=$work/token COMPOSE_FILE=$dir/compose.yaml
mkdir -p "$OGM_RAILWAY_UPLOAD" "$OGM_RAILWAY_VARS" "$OGM_ENV_DIR" "$work/bin" "$work/data"
trap 'docker compose down -v --remove-orphans > /dev/null 2>&1; rm -rf -- "$work"' EXIT
pass() { printf 'PASS %s\n' "$*"; }
# Railway publishes no limit; people report refusals from about 45 MB on.
max_upload=$((40 * 1000 * 1000))

git -C "$root" archive HEAD | tar -x -C "$OGM_RAILWAY_UPLOAD"
git -C "$root" ls-files -c -i -z --exclude-from=.railwayignore | (cd -- "$OGM_RAILWAY_UPLOAD" && xargs -0 rm -f --)
upload=$(tar -c -C "$OGM_RAILWAY_UPLOAD" . | gzip | wc -c)
((upload < max_upload)) || { printf 'FAIL the upload is %s MB\n' "$((upload / 1000000))"; exit 1; }
pass "upload $((upload / 1000000)) MB"

# Made-up settings in the places a real host has them. The NUC's own addresses must not reach the containers.
secret() { printf 'fixture-%s-0123456789012345678901234567' "$1"; }
cat > "$OGM_ENV_DIR/api.env" << ENV
OGM_DATA_DIR=$work/data
OGM_PUBLIC_ORIGIN=https://nuc.example
OGM_APP_ORIGIN=https://app.example
OGM_GAMES_ORIGIN=https://nuc.example:10000
OGM_INTERNAL_TOKEN=$(secret internal)
OGM_ARTIFACT_PROOF_SECRET=$(secret proof)
OGM_JOB_TOKEN_SECRET=$(secret job)
OGM_BLOB_SIGNING_KEY=$(secret blob)
OGM_PLAY_TOKEN_SECRET=$(secret play)
OGM_ROOMS_INTERNAL_SECRET=$(secret rooms)
OGM_WS_TOKEN_SECRET=$(secret ws)
OGM_SESSION_SECRET=$(secret session)
OGM_INSTANCE_REPO=example/ogm-games
OGM_VAPID_SUBJECT=ops@example.com
SMTP_URL=smtp://nuc.example
SMTP_FROM=ops@example.com
ENV
grep -E '^OGM_(WS_TOKEN|ROOMS_INTERNAL)_SECRET=' "$OGM_ENV_DIR/api.env" > "$OGM_ENV_DIR/rooms.env"
printf 'OGM_GAMES_ORIGIN=https://games.example\nOGM_PUBLIC_ASSET_ORIGIN=\nSMTP_URL=\nRESEND_API_KEY=fixture\n' \
  > "$OGM_ENV_DIR/railway-api.env"
cat -- "$extra" >> "$OGM_ENV_DIR/railway-api.env"
printf 'OGM_GAMES_ORIGIN=https://games.example\n' > "$OGM_ENV_DIR/railway-rooms.env"
printf 'OGM_RAILWAY_API_ORIGIN=https://api.up.example\nOGM_RAILWAY_ROOMS_ORIGIN=http://127.0.0.1:18302\n' \
  > "$OGM_ENV_DIR/railway.env"
echo project-token > "$OGM_RAILWAY_TOKEN_FILE"

# Railway, played by docker. The CLI keeps the variables it is given and restarts the api; the relay runs a command in
# its container or copies a file there; and its public address is the container's port.
cat > "$work/bin/railway" << 'FAKE'
#!/usr/bin/env bash
case $1 in
  variable) printf '%s=%s\n' "$7" "$(cat)" >> "$OGM_RAILWAY_VARS/$4.env" ;;
  redeploy) docker compose restart "$3" 2> /dev/null ;;
esac
FAKE
printf '#!/usr/bin/env bash\nexec docker compose exec -T api sh -c "${*: -1}"\n' > "$work/bin/ssh"
printf '#!/usr/bin/env bash\nto=${*: -1}\nexec docker compose cp "${*: -2:1}" "api:${to#*:}" 2> /dev/null\n' > "$work/bin/scp"
printf '#!/usr/bin/env bash\nexec %q "${@//https:\\/\\/api.up.example/http://127.0.0.1:18300}"\n' "$(command -v curl)" \
  > "$work/bin/curl"
chmod +x "$work"/bin/*
export PATH=$work/bin:$PATH

"$root/ops/bin/ogm-railway-env" sync > "$work/sync.log" || { cat "$work/sync.log"; exit 1; }
! grep -h nuc.example "$OGM_RAILWAY_VARS"/*.env || { echo 'FAIL an address of this host went to Railway'; exit 1; }

docker compose build
docker compose up -d
for port in 18300 18302; do
  for _ in $(seq 60); do
    curl -fsS "http://127.0.0.1:$port/healthz" > /dev/null 2>&1 && break
    sleep 1
  done
  curl -fsS "http://127.0.0.1:$port/healthz" > /dev/null || { docker compose logs; exit 1; }
done
pass 'both images start with the variables ogm-railway-env sets'

if [[ -n $database ]]; then
  cp -- "$database" "$work/data/ogm.sqlite3"
else
  node --no-warnings --input-type=module -e '
    const { migrate, openDb } = await import(process.argv[1]);
    const { sqlite } = openDb(process.argv[2]);
    migrate({ sqlite });
    sqlite.prepare("INSERT INTO app_meta (key, value) VALUES (?, ?)").run("compose-test", "from this host");
    sqlite.close();' "$root/packages/db/dist/index.js" "$work/data/ogm.sqlite3"
fi
"$root/ops/bin/ogm-db" railway-load > "$work/load.log" 2>&1 || { cat "$work/load.log"; docker compose logs api | tail -20; exit 1; }
if [[ -z $database ]]; then
  docker compose exec -T api node -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync("/data/ogm.sqlite3", { readOnly: true });
    if (!db.prepare("SELECT 1 FROM app_meta WHERE key = ?").get("compose-test")) process.exit(1);' 2> /dev/null ||
    { echo 'FAIL the API runs on another database than the one loaded'; exit 1; }
fi
pass "ogm-db railway-load: $(tail -n 1 "$work/load.log")"

env_dir=$OGM_ENV_DIR
# shellcheck source=remote.sh
source "$dir/remote.sh"
api_run 'cd /app/services/api && exec setpriv --reuid=node --regid=node --init-groups node --input-type=module -' \
  < "$dir/smoke-seed.mjs" | node "$dir/smoke-client.mjs" http://127.0.0.1:18300 http://127.0.0.1:18302
# What the API says about mail when it starts: `admin-inbox` means that nobody receives any.
printf 'mail sender: %s\n' "$(docker compose logs api 2> /dev/null | sed -n 's/.*"event":"auth-ready","mailSender":"\([^"]*\)".*/\1/p' | tail -n 1)"
docker stats --no-stream --format 'memory {{.Name}} {{.MemUsage}}' $(docker compose ps -q)
docker image ls --format 'image {{.Repository}}:{{.Tag}} {{.Size}}' | grep -E 'ogm-(api|rooms):local'
[[ -z $then_run ]] || bash -c "$then_run"

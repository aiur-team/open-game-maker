#!/usr/bin/env bash
# The staging tunnel (#3315) must expose only the Access-gated preview and the staging games host, and the health audit
# must notice when the running tunnel serves anything else (a dashboard override, an extra hostname).
set -euo pipefail

repo=$(git -C "$(dirname -- "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
source "$repo/ops/test/lib.sh"
scratch=$(mktemp -d)
server_pid=
cleanup() {
  [[ -z $server_pid ]] || kill "$server_pid" 2> /dev/null || true
  rm -rf -- "$scratch"
}
trap cleanup EXIT

tunnel=$repo/ops/bin/ogm-tunnel
export OGM_ENV_DIR=$scratch/env OGM_CLOUDFLARE_DIR=$scratch/cloudflare OGM_TUNNEL_DIR=$scratch/state
mkdir -p "$OGM_ENV_DIR" "$OGM_CLOUDFLARE_DIR"
write_env() {
  printf 'OGM_SECRET=never-print-me\nOGM_WEB_PREVIEW_PORT=%s\nOGM_WEB_PREVIEW_TUNNEL_ORIGIN=%s\n' "$1" "$2" \
    > "$OGM_ENV_DIR/web.env"
  printf 'OGM_GAMES_PORT=%s\nOGM_GAMES_STAGING_ORIGIN="%s"\nOGM_ENFORCE_FRAME_ASSET_AUTH=%s\n' "$3" "$4" \
    "${5:-true}" > "$OGM_ENV_DIR/games.env"
  printf 'OGM_ENFORCE_FRAME_ASSET_AUTH=%s\n' "${6-1}" > "$OGM_ENV_DIR/api.env"
}
write_env 3500 https://preview.example.test 3300 https://games-staging.games.example.test

"$tunnel" render > "$scratch/config.yml"
expected='ingress:
  - hostname: preview.example.test
    service: http://127.0.0.1:3500
  - hostname: games-staging.games.example.test
    service: http://127.0.0.1:3300
  - service: http_status:404'
assert_eq "$expected" "$(grep -v '^#' "$scratch/config.yml")" 'only the preview and staging games host, then a 404'
assert_not_grep 'never-print-me' "$scratch/config.yml"
if command -v cloudflared > /dev/null; then
  cloudflared tunnel --config "$scratch/config.yml" ingress validate > /dev/null
  cloudflared tunnel --config "$scratch/config.yml" ingress rule https://api.example.test/ > "$scratch/rule.txt"
  assert_grep 'http_status:404' "$scratch/rule.txt"
fi

refuses() {
  local message=$1
  shift
  write_env "$@"
  if "$tunnel" render > /dev/null 2> "$scratch/error.txt"; then fail "render should refuse: $message"; fi
  assert_grep "$message" "$scratch/error.txt"
}
refuses '40xx port' 4000 https://preview.example.test 3300 https://games-staging.example.test
refuses '40xx port' 3500 https://preview.example.test 4099 https://games-staging.example.test
refuses 'OGM_WEB_PREVIEW_TUNNEL_ORIGIN in web.env' 3500 https://app.example.test 3300 https://games-staging.example.test
refuses 'OGM_WEB_PREVIEW_TUNNEL_ORIGIN in web.env' 3500 https://preview.example.test:8444 3300 \
  https://games-staging.example.test
refuses 'OGM_GAMES_STAGING_ORIGIN in games.env' 3500 https://preview.example.test 3300 https://games.example.test
refuses 'ports must differ' 3300 https://preview.example.test 3300 https://games-staging.example.test
refuses 'valid OGM_GAMES_PORT' 3500 https://preview.example.test 70000 https://games-staging.example.test
refuses 'OGM_WEB_PREVIEW_TUNNEL_ORIGIN in web.env' 3500 https://preview.example.test/ 3300 \
  https://games-staging.example.test
# The staging games host bypasses Access, so the tunnel never starts while legacy frame URLs are still served.
refuses 'OGM_ENFORCE_FRAME_ASSET_AUTH=true in games.env' 3500 https://preview.example.test 3300 \
  https://games-staging.example.test false
refuses 'OGM_ENFORCE_FRAME_ASSET_AUTH=true in api.env' 3500 https://preview.example.test 3300 \
  https://games-staging.example.test true ''
write_env 3500 https://preview.example.test 3300 https://games-staging.games.example.test

# run: the unit's cloudflared gets the rendered config and the private token file, never the token on its command line.
fake=$scratch/cloudflared
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$@" > "%s/argv"\n' "$scratch" > "$fake"
chmod +x "$fake"
if OGM_CLOUDFLARED=$fake "$tunnel" run 2> "$scratch/error.txt"; then fail 'run needs a token'; fi
assert_grep 'tunnel.token' "$scratch/error.txt"
printf 'secret-token\n' > "$OGM_CLOUDFLARE_DIR/tunnel.token"
chmod 0644 "$OGM_CLOUDFLARE_DIR/tunnel.token"
if OGM_CLOUDFLARED=$fake "$tunnel" run 2> "$scratch/error.txt"; then fail 'run refuses a readable token'; fi
chmod 0600 "$OGM_CLOUDFLARE_DIR/tunnel.token"
# A check that fails inside the rendered config stops run before cloudflared starts or a config is written.
write_env 4001 https://preview.example.test 3300 https://games-staging.games.example.test
if OGM_CLOUDFLARED=$fake "$tunnel" run 2> /dev/null; then fail 'run must refuse a 40xx port'; fi
[[ ! -e $scratch/argv && ! -e $OGM_TUNNEL_DIR/config.yml ]] || fail 'a refused render must not start cloudflared'
write_env 3500 https://preview.example.test 3300 https://games-staging.games.example.test
OGM_CLOUDFLARED=$fake "$tunnel" run
assert_eq "tunnel --no-autoupdate --metrics 127.0.0.1:20241 --config $OGM_TUNNEL_DIR/config.yml run --token-file $OGM_CLOUDFLARE_DIR/tunnel.token" \
  "$(tr '\n' ' ' < "$scratch/argv" | sed 's/ $//')" 'cloudflared arguments'
assert_not_grep 'secret-token' "$scratch/argv"
assert_eq "$(cat "$scratch/config.yml")" "$(cat "$OGM_TUNNEL_DIR/config.yml")" 'run uses the rendered template'
assert_eq 700 "$(stat -c '%a' "$OGM_TUNNEL_DIR")" 'state dir is private'

# audit: compare cloudflared's live /config with the template.
port_file=$scratch/port
node --input-type=module - "$scratch/live.json" "$port_file" <<'EOF' &
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
const [live, portFile] = process.argv.slice(2);
const server = createServer((request, response) => {
  if (request.url !== '/config') return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': 'application/json' }).end(readFileSync(live));
});
server.listen(0, '127.0.0.1', () => writeFileSync(portFile, String(server.address().port)));
EOF
server_pid=$!
for _ in $(seq 50); do [[ -s $port_file ]] && break; sleep 0.1; done
export OGM_TUNNEL_METRICS=127.0.0.1:$(cat "$port_file")
live() {
  printf '{"version":3,"config":{"ingress":[%s],"warp-routing":{"enabled":false}}}' "$1" > "$scratch/live.json"
}
matching='{"hostname":"preview.example.test","service":"http://127.0.0.1:3500","originRequest":{}},
{"hostname":"games-staging.games.example.test","service":"http://127.0.0.1:3300"},{"service":"http_status:404"}'
live "$matching"
"$tunnel" audit > "$scratch/audit.txt"
assert_grep 'ingress matches template (3 rules)' "$scratch/audit.txt"

live '{"hostname":"preview.example.test","service":"http://127.0.0.1:3500"},
{"hostname":"games-staging.games.example.test","service":"http://127.0.0.1:3300"},
{"hostname":"aiur.example.test","service":"http://127.0.0.1:4000"},{"service":"http_status:404"}'
if "$tunnel" audit > "$scratch/audit.txt"; then fail 'an extra hostname is drift'; fi
assert_grep '+ aiur.example.test -> http://127.0.0.1:4000' "$scratch/audit.txt"

live '{"hostname":"preview.example.test","service":"http://127.0.0.1:3501"},{"service":"http_status:404"}'
if "$tunnel" audit > "$scratch/audit.txt"; then fail 'a moved port is drift'; fi
assert_grep '- preview.example.test -> http://127.0.0.1:3500' "$scratch/audit.txt"
assert_grep '- games-staging.games.example.test -> http://127.0.0.1:3300' "$scratch/audit.txt"

kill "$server_pid"
wait "$server_pid" 2> /dev/null || true
server_pid=
status=0
"$tunnel" audit > "$scratch/audit.txt" || status=$?
assert_eq 3 "$status" 'a stopped tunnel is reported apart from drift'
assert_grep 'tunnel: not running' "$scratch/audit.txt"

printf 'tunnel tests passed\n'

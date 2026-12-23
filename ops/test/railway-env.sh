#!/usr/bin/env bash
# ogm-railway-env sync against a fake railway binary (#3323): only prod names, values on stdin, never printed, and what
# must differ on Railway (#3308).

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

[[ -f $repo/packages/config/dist/names.js ]] || pnpm --dir "$repo" --filter @ogm/config build > /dev/null

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
sync=$repo/ops/bin/ogm-railway-env
export HOME=$scratch/home OGM_ENV_DIR=$scratch/env OGM_RAILWAY_TOKEN_FILE=$scratch/railway.token
export OGM_RAILWAY_BIN=$scratch/railway
mkdir -p "$HOME" "$OGM_ENV_DIR"

# The fake logs argv and the value it read from stdin to separate files, so the test can tell them apart.
cat > "$OGM_RAILWAY_BIN" << FAKE
#!/usr/bin/env bash
printf '%s\n' "\$*" >> '$scratch/argv'
printf '%s=%s\n' "\${@: -1}" "\$(cat)" >> '$scratch/stdin'
printf 'token=%s\n' "\$RAILWAY_TOKEN" >> '$scratch/tokens'
printf 'echoing a value: %s\n' "secret-session-0123456789"
FAKE
chmod +x "$OGM_RAILWAY_BIN"

cat > "$OGM_ENV_DIR/api.env" << 'ENV'
OGM_SESSION_SECRET=secret-session-0123456789
OGM_WS_TOKEN_SECRET="secret-ws-0123456789abcdef"
OGM_APP_ORIGIN=https://app.example
OGM_INTERNAL_TOKEN=
OGM_API_PORT=3100
OGM_PUBLIC_ORIGIN=https://nuc.example
OGM_GAMES_ORIGIN=https://nuc.example:10000
SMTP_URL=smtp://user:secret-smtp-0123456789@mail.example
OGM_DATA_DIR=/home/nuc/.local/share/ogm/data
AIUR_API_TOKEN=secret-aiur-0123456789
OGM_COMMIT_SERVICE_TOKEN=secret-commit-0123456789
ENV
cat > "$OGM_ENV_DIR/rooms.env" << 'ENV'
OGM_WS_TOKEN_SECRET=secret-ws-0123456789abcdef
OGM_ROOMS_PORT=3200
OGM_ROOMS_SEAT_RECONNECT_SEC=45
ENV
cat > "$OGM_ENV_DIR/railway-api.env" << 'ENV'
OGM_GAMES_ORIGIN=https://games.example
OGM_PREVIEW_ORIGINS=https://rehearsal.example
SMTP_URL=
RESEND_API_KEY=secret-resend-0123456789
ENV

# No public address yet: refuse, and say where it comes from.
set +e
"$sync" sync --dry-run > "$scratch/out" 2>&1
code=$?
set -e
assert_eq 65 "$code" 'a missing public address exits 65'
assert_grep 'set OGM_RAILWAY_API_ORIGIN in' "$scratch/out"
printf 'OGM_RAILWAY_API_ORIGIN=https://api.up.example\nOGM_RAILWAY_ROOMS_ORIGIN=https://rooms.up.example\n' \
  > "$OGM_ENV_DIR/railway.env"

# No token: refuse before calling the CLI.
set +e
"$sync" sync > "$scratch/out" 2>&1
code=$?
set -e
assert_eq 65 "$code" 'a missing token exits 65'
[[ ! -e $scratch/argv ]] || fail 'the CLI ran without a token'

# Dry run: names only, no CLI call.
"$sync" sync --dry-run > "$scratch/dry"
assert_grep 'api: would set OGM_SESSION_SECRET' "$scratch/dry"
assert_grep 'api: would set OGM_WS_TOKEN_SECRET' "$scratch/dry"
assert_grep 'rooms: would set OGM_ROOMS_SEAT_RECONNECT_SEC' "$scratch/dry"
assert_grep 'api: skip OGM_INTERNAL_TOKEN (blank in api.env)' "$scratch/dry"
assert_grep 'api: skip SMTP_URL (blank in railway-api.env)' "$scratch/dry"
[[ ! -e $scratch/argv ]] || fail 'the dry run called the CLI'

printf 'project-token-abc\n' > "$OGM_RAILWAY_TOKEN_FILE"
"$sync" sync > "$scratch/out"
assert_grep 'api: set OGM_SESSION_SECRET' "$scratch/out"
assert_grep 'api: set OGM_APP_ORIGIN' "$scratch/out"
assert_grep 'rooms: set OGM_WS_TOKEN_SECRET' "$scratch/out"
assert_grep 'variable set --service api --skip-deploys --stdin OGM_SESSION_SECRET' "$scratch/argv"
assert_grep 'variable set --service rooms --skip-deploys --stdin OGM_ROOMS_SEAT_RECONNECT_SEC' "$scratch/argv"
assert_grep 'OGM_SESSION_SECRET=secret-session-0123456789' "$scratch/stdin"
assert_grep 'OGM_WS_TOKEN_SECRET=secret-ws-0123456789abcdef' "$scratch/stdin"
assert_grep 'token=project-token-abc' "$scratch/tokens"
# Railway's own ports, addresses and Dockerfiles, and railway-api.env over api.env: no address of the NUC goes out.
for line in RAILWAY_DOCKERFILE_PATH=services/api/Dockerfile RAILWAY_DOCKERFILE_PATH=services/rooms/Dockerfile \
  PORT=8080 OGM_API_PORT=4300 OGM_PUBLIC_ORIGIN=https://api.up.example OGM_ROOMS_PUBLIC_URL=https://rooms.up.example \
  OGM_ROOMS_INTERNAL_URL=http://rooms.railway.internal:8080 OGM_API_INTERNAL_URL=http://api.railway.internal:4300 \
  OGM_GAMES_ORIGIN=https://games.example OGM_PREVIEW_ORIGINS=https://rehearsal.example \
  RESEND_API_KEY=secret-resend-0123456789; do
  assert_grep "$line" "$scratch/stdin"
done
for left in nuc.example 3100 secret-smtp; do assert_not_grep "$left" "$scratch/stdin"; done
# Allowlist: paths, studio-only names and other units' names never leave the NUC.
for name in OGM_DATA_DIR AIUR_API_TOKEN OGM_COMMIT_SERVICE_TOKEN OGM_ROOMS_PORT OGM_INTERNAL_TOKEN SMTP_URL; do
  assert_not_grep " $name" "$scratch/argv"
done
assert_not_grep 'OGM_ROOMS_SEAT_RECONNECT_SEC' <(grep -- '--service api' "$scratch/argv")
# No value reaches argv or the printed output, including what the CLI itself echoes.
for secret in secret- https://app.example 45; do
  assert_not_grep "=$secret" "$scratch/argv"
done
assert_not_grep 'secret-' "$scratch/out"
assert_not_grep 'https://app.example' "$scratch/out"

# A build from before a name was added: refuse, or that name would silently stay behind.
old=$scratch/old
mkdir -p "$old/ops/bin" "$old/packages/config/dist"
cp "$sync" "$old/ops/bin/"
echo 'export const OGM_ENV_NAMES = [];' > "$old/packages/config/dist/names.js"
echo 'NEW_SETTING=' > "$old/.env.example"
set +e
"$old/ops/bin/${sync##*/}" sync --dry-run > "$scratch/out" 2>&1
code=$?
set -e
assert_eq 65 "$code" 'an old build of the names exits 65'
assert_grep 'the build of @ogm/config is older than NEW_SETTING' "$scratch/out"

# A failed set is reported by name and fails the run.
printf 'exit 1\n' >> "$OGM_RAILWAY_BIN"
set +e
"$sync" sync > "$scratch/out" 2>&1
code=$?
set -e
assert_eq 1 "$code" 'a failed set exits 1'
assert_grep 'api: FAILED OGM_SESSION_SECRET (exit 1)' "$scratch/out"
assert_not_grep 'secret-' "$scratch/out"
echo 'railway-env: ok'

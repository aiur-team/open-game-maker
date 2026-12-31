#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/web-deploy-state.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/bin"

cat > "$scratch/bin/date" <<'DATE'
#!/usr/bin/env bash
for arg in "$@"; do
  case "$arg" in
    -d|--date|--date=*) exec /usr/bin/date "$@" ;;
  esac
done
exec /usr/bin/date -d "@$CLOCK" "$@"
DATE
chmod +x "$scratch/bin/date"
export PATH="$scratch/bin:$PATH" TZ=UTC HOME="$scratch/home"
old=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
new=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb

clock_at() {
  CLOCK=$(/usr/bin/date -d "$1" +%s)
  export CLOCK
}

scenario() {
  export OGM_EXECUTOR_DIR="$scratch/$1" HS_ATTENTION="$scratch/$1/attention.log"
  mkdir "$OGM_EXECUTOR_DIR"
}

locked() (
  source "$root/apps/web/tools/deploy-lib.sh" || return
  source "$root/apps/web/tools/deploy-state.sh" || return
  web_deploy_lock || return
  "$@"
)

expect_status() {
  local want=$1 status=0
  shift
  "$@" || status=$?
  if [[ "$status" != "$want" ]]; then
    printf 'expected status %s, got %s: %s\n' "$want" "$status" "$*" >&2
    exit 1
  fi
}

scenario daily
clock_at '2026-11-01 07:15 UTC'
expect_status 0 locked web_deploy_allowed manual "$old"
expect_status 0 locked web_deploy_allowed nightly "$old"
locked web_deploy_record "$old" pending
locked web_deploy_record "$old" passed
[[ -s "$OGM_EXECUTOR_DIR/.last-web-deploy" ]]
# The UTC date changed and more than 20 hours elapsed. In Los Angeles, it is still the same day.
clock_at '2026-11-02 06:30 UTC'
expect_status 75 locked web_deploy_allowed nightly "$new"
expect_status 75 locked web_deploy_allowed manual "$new"
[[ ! -e "$HS_ATTENTION" ]]

# An admin has paused Netlify on Admin > Resources: no upload, by hand or at night, and the daily slot stays open.
scenario stopped
stops="$HOME/.local/share/ogm/cost-stops.json"
mkdir -p "$(dirname "$stops")"
for written in '{"stopped":["images","netlify"]}' 'half a fi'; do
  printf '%s\n' "$written" > "$stops"
  expect_status 75 locked web_deploy_allowed manual "$old"
  expect_status 75 locked web_deploy_allowed nightly "$old"
done
printf '{"stopped":["images"]}\n' > "$stops"
expect_status 0 locked web_deploy_allowed manual "$old"

scenario rolling
clock_at '2026-12-12 07:59 UTC'
uploaded_at=$CLOCK
locked web_deploy_record "$old" pending
# A QA run that finishes after midnight must preserve the upload timestamp.
clock_at '2026-12-12 08:10 UTC'
locked web_deploy_record "$old" passed "$uploaded_at"
clock_at '2026-12-12 13:00 UTC'
expect_status 75 locked web_deploy_allowed nightly "$new"
expect_status 75 locked web_deploy_allowed manual "$new"
clock_at '2026-12-13 03:59 UTC'
expect_status 0 locked web_deploy_allowed nightly "$new"
expect_status 75 locked web_deploy_allowed nightly "$old"
expect_status 0 locked web_deploy_allowed manual "$old"
[[ ! -e "$HS_ATTENTION" ]]

for previous_qa in failed pending; do
  scenario "$previous_qa"
  clock_at '2026-12-12 13:00 UTC'
  locked web_deploy_record "$old" pending
  if [[ "$previous_qa" == failed ]]; then
    locked web_deploy_record "$old" failed
  fi
  clock_at '2026-12-13 13:00 UTC'
  expect_status 75 locked web_deploy_allowed nightly "$new"
  [[ -s "$HS_ATTENTION" ]]
  expect_status 0 locked web_deploy_allowed manual "$new"
done

scenario uploading
clock_at '2026-12-12 13:00 UTC'
locked web_deploy_record "$old" uploading
clock_at '2026-12-13 13:00 UTC'
expect_status 75 locked web_deploy_allowed nightly "$new"
[[ -s "$HS_ATTENTION" ]]
expect_status 75 locked web_deploy_allowed manual "$new"

scenario legacy
clock_at '2026-12-12 13:00 UTC'
printf '%s\n' "$CLOCK" > "$OGM_EXECUTOR_DIR/.last-web-deploy"
expect_status 75 locked web_deploy_allowed nightly "$new"
expect_status 75 locked web_deploy_allowed manual "$new"

scenario overlapping
mkfifo "$scratch/ready" "$scratch/release"
exec {ready}<>"$scratch/ready" {release}<>"$scratch/release"
hold_manual_deploy() {
  web_deploy_allowed manual "$old" || return
  printf 'ready\n' >&"$ready"
  IFS= read -r -t 10 <&"$release" || return
  web_deploy_record "$old" pending
}
locked hold_manual_deploy &
manual_pid=$!
IFS= read -r -t 10 <&"$ready"
contender_status=0
timeout 1 bash -euo pipefail -c '
  source "$1/apps/web/tools/deploy-lib.sh"
  source "$1/apps/web/tools/deploy-state.sh"
  web_deploy_lock
  web_deploy_allowed nightly "$2"
' bash "$root" "$new" || contender_status=$?
printf 'release\n' >&"$release"
wait "$manual_pid"
if [[ "$contender_status" != 124 && "$contender_status" != 75 ]]; then
  printf 'nightly deploy entered while a manual deploy held the lock (status %s)\n' "$contender_status" >&2
  exit 1
fi
expect_status 75 locked web_deploy_allowed nightly "$new"

scenario publish_lock
exec {publish_lock}>>"$OGM_EXECUTOR_DIR/.web-deploy.lock"
flock "$publish_lock"
export REAL_FLOCK
REAL_FLOCK=$(command -v flock)
cat > "$scratch/bin/flock" <<'FLOCK'
#!/usr/bin/env bash
[[ $1 == -w && $2 == 900 ]] || exit 99
printf 'waiting\n' > "$SLEEP_SIGNAL"
exec "$REAL_FLOCK" "$@"
FLOCK
chmod +x "$scratch/bin/flock"
hash -r
export SLEEP_SIGNAL="$scratch/ready"
(
  exec {publish_lock}>&-
  source "$root/apps/web/tools/deploy-lib.sh"
  source "$root/apps/web/tools/deploy-state.sh"
  web_deploy_lock nightly
  web_deploy_allowed nightly "$new"
) &
nightly_pid=$!
IFS= read -r -t 10 <&"$ready"
"$REAL_FLOCK" -u "$publish_lock"
wait "$nightly_pid"
rm "$scratch/bin/flock"
hash -r

scenario entrypoint
checkout="$scratch/checkout"
mkdir -p "$checkout/apps/web/tools" "$checkout/ops/bin"
cp "$root/ops/bin/cost-stop.sh" "$checkout/ops/bin/"
cp "$root/apps/web/tools/"{deploy{,-state,-lib}.sh,games-origin.mjs} "$checkout/apps/web/tools/"
git init --quiet "$checkout"
git -C "$checkout" -c user.name=Test -c user.email=test@example.invalid commit --quiet --allow-empty -m 'test app deploy'
head=$(git -C "$checkout" rev-parse HEAD)
export BUILD_CALLS="$scratch/build-calls" REAL_NODE
REAL_NODE=$(command -v node)
export OGM_ENV_DIR="$scratch/env"
release_env="$HOME/.config/ogm/env"
mkdir -p "$OGM_ENV_DIR" "$release_env"
printf 'OGM_EXECUTOR_DIR="%s"\n' "$OGM_EXECUTOR_DIR" > "$release_env/web-deploy.env"
cat > "$scratch/bin/node" <<'COMMAND'
#!/usr/bin/env bash
if [[ ${0##*/} == node && ${1:-} == --input-type=module ]]; then
  exec "$REAL_NODE" "$@"
fi
printf '%s\n' "$0" >> "$BUILD_CALLS"
exit 99
COMMAND
cp "$scratch/bin/node" "$scratch/bin/netlify"
chmod +x "$scratch/bin/"{node,netlify}

clock_at '2026-12-12 13:00 UTC'
locked web_deploy_record "$old" pending
expect_status 0 env -u OGM_EXECUTOR_DIR bash "$checkout/apps/web/tools/deploy.sh"
[[ ! -e "$BUILD_CALLS" && ! -e "$HS_ATTENTION" ]]
clock_at '2026-12-13 13:00 UTC'
expect_status 0 bash "$checkout/apps/web/tools/deploy.sh" --nightly "$head"
[[ ! -e "$BUILD_CALLS" ]]
grep -Fq 'post-deploy QA status pending' "$HS_ATTENTION"

printf 'OGM_EXECUTOR_DIR=relative\n' > "$release_env/web-deploy.env"
expect_status 1 env -u OGM_EXECUTOR_DIR bash "$checkout/apps/web/tools/deploy.sh"
expect_status 1 bash "$checkout/apps/web/tools/deploy.sh" --nightly "$head"
printf 'OGM_EXECUTOR_DIR="%s"\n' "$OGM_EXECUTOR_DIR" > "$release_env/web-deploy.env"
alternate_dir="$scratch/other-executor"
expect_status 1 env OGM_EXECUTOR_DIR="$alternate_dir" bash "$checkout/apps/web/tools/deploy.sh"
expect_status 1 env OGM_EXECUTOR_DIR="$alternate_dir" bash "$checkout/apps/web/tools/deploy.sh" --nightly "$head"
[[ ! -e "$BUILD_CALLS" && ! -e "$alternate_dir" ]]

# A stale preview override must not make production try to acquire its publish lock twice.
export OGM_WEB_DEPLOY_LOCK="$OGM_EXECUTOR_DIR/.web-deploy.lock"
expect_status 99 timeout 3 bash "$checkout/apps/web/tools/deploy.sh"
[[ $(wc -l < "$BUILD_CALLS") == 1 ]]

# Staging uses its checkout lock and reaches the build even while the publisher lock is held.
locked expect_status 99 timeout 3 bash "$checkout/apps/web/tools/deploy.sh" --stage "$scratch/staged"
[[ $(wc -l < "$BUILD_CALLS") == 2 ]]

printf 'web deploy state checks passed\n'

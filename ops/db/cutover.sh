# This host's database on Railway, sourced by ops/bin/ogm-db (#3319, #3308).
#   railway-load  copies the database to the Railway api service and starts that API on the copy. This host's API keeps
#                 running and players notice nothing: this is what a rehearsal uses.
#   cutover       the switch itself: maintenance on, this host's API stopped, then the same copy and the push key.
# --dry-run prints every step and changes nothing.
#
# Railway takes files only while the service runs, and a database must not be replaced under a running API. So the copy
# goes to /data/incoming, and services/api/docker-start.sh puts it in place when the API starts again. The database that
# was there is kept in /data/replaced-<time>.
source "$repo/ops/railway/remote.sh"

# step <text>: a numbered line per step, marked when nothing is run.
step() {
  local mark=
  steps=$((steps + 1))
  [[ $mode == dry-run ]] && mark='[dry-run] '
  printf '%sstep %s: %s\n' "$mark" "$steps" "$1"
}

# load [<push key file>]: snapshot, upload, compare, restart. Expects $dir, $out and $mode.
load() {
  local push_key=${1:-} origin snap expected actual since uptime wait=${OGM_RAILWAY_LOAD_WAIT_SEC:-300}
  local service=${OGM_RAILWAY_API_SERVICE:-api} token_file=${OGM_RAILWAY_TOKEN_FILE:-$HOME/.config/ogm/railway.token}
  origin=$(env_value "$env_dir/railway.env" OGM_RAILWAY_API_ORIGIN)
  snap=${out:-$(dirname -- "$dir")/cutover}/ogm-$(date -u +%Y%m%dT%H%M%SZ).sqlite3
  step "snapshot to $snap (online backup, integrity_check, foreign_key_check, sha256 manifest)"
  if [[ $mode != dry-run ]]; then
    install -d -m 0700 "$(dirname -- "$snap")"
    (snapshot "$snap") || return 1
  fi
  step 'upload to /data/incoming in the api container, and compare the sha256 there'
  if [[ $mode != dry-run ]]; then
    expected=$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).sha256)' \
      "$snap.manifest.json")
    api_run 'mkdir -p -m 0700 /data/incoming' && api_put "$snap" /data/incoming/upload || return 1
    actual=$(api_run 'sha256sum /data/incoming/upload') || return 1
    [[ -n $expected && ${actual%% *} == "$expected" ]] ||
      { printf 'ogm-db: the uploaded copy differs from the snapshot; Railway still has its old database\n' >&2; return 1; }
    api_run 'mv /data/incoming/upload /data/incoming/ogm.sqlite3' || return 1
  fi
  if [[ -n $push_key ]]; then
    step "upload the Web Push key $push_key, so that phones keep their notifications"
    [[ $mode == dry-run ]] || api_put "$push_key" /data/ogm-api.vapid.json || return 1
  fi
  step "restart the Railway API, which puts the copy in place and runs the migrations"
  [[ $mode != dry-run ]] || return 0
  since=$SECONDS
  RAILWAY_TOKEN=$(tr -d '[:space:]' < "$token_file") railway redeploy --service "$service" --yes > /dev/null || return 1
  while ((SECONDS - since < wait)); do
    sleep "${OGM_RAILWAY_LOAD_POLL_SEC:-5}"
    # Only an API that started after the restart counts.
    uptime=$(curl -fsS --max-time 10 "${origin%/}/healthz" 2> /dev/null | sed -n 's/.*"uptimeSec":\([0-9]*\).*/\1/p')
    [[ -n $uptime ]] && ((uptime <= SECONDS - since)) || continue
    api_run 'test ! -e /data/incoming/ogm.sqlite3' ||
      { printf 'ogm-db: the API started but did not take the copy; deploy a newer image\n' >&2; return 1; }
    printf 'the Railway API runs on %s\n' "$(basename -- "$snap")"
    return 0
  done
  printf 'ogm-db: the Railway API did not come back within %s s; see: railway logs --service %s --lines 50\n' "$wait" "$service" >&2
  return 1
}

parse_load() {
  mode=run out= steps=0
  while [[ $# -gt 0 ]]; do
    case $1 in
      --out) [[ $# -ge 2 ]] || usage; out=$2; shift 2 ;;
      --dry-run) mode=dry-run; shift ;;
      *) usage ;;
    esac
  done
  dir=$(data_dir)
  [[ -f $dir/ogm.sqlite3 ]] || die "no database at $dir/ogm.sqlite3"
  api_relay > /dev/null || exit 1
}

railway_load() {
  local mode out dir steps
  parse_load "$@"
  # No push key: Railway's API then makes its own, and a rehearsal can't notify anybody.
  load || die 'nothing on this host changed'
  [[ $mode != dry-run ]] || printf 'dry run: nothing was changed.\n'
}

cutover() {
  local mode out dir steps push_key systemctl=${OGM_SYSTEMCTL:-systemctl}
  local units='ogm-api.socket ogm-api-public.socket ogm-api.service'
  parse_load "$@"
  push_key=$(env_value "$env_dir/api.env" OGM_VAPID_KEY_FILE)
  push_key=${push_key:-$HOME/.config/ogm/env/ogm-api.vapid.json}
  [[ -f $push_key ]] || die "no Web Push key at $push_key (OGM_VAPID_KEY_FILE in api.env)"
  local undo="To go back:
  1. $systemctl --user start $units    (this host's database was never changed)
  2. ogm-db maintenance off
  3. the app back to this host's API: ogm-app-deploy rollback"
  step "maintenance on: touch $dir/maintenance (API writes answer 503, reads still served)"
  [[ $mode == dry-run ]] || maintenance on
  # The flag only gates requests; the API's own loops (scheduler, feeds, intake) keep writing until it stops.
  step "stop this host's API so nothing writes after the snapshot: $systemctl --user stop $units"
  # shellcheck disable=SC2086
  if [[ $mode != dry-run ]] && ! $systemctl --user stop $units; then
    printf 'ogm-db: could not stop the API\n%s\n' "$undo" >&2
    exit 1
  fi
  load "$push_key" || { printf '%s\n' "$undo" >&2; exit 1; }
  if [[ $mode == dry-run ]]; then printf 'dry run: nothing was changed.\n'; else printf 'Next: ogm-railway-deploy checks it, then the app moves to it.\n'; fi
  printf '%s\n' "$undo"
}

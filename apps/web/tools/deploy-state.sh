# The public app's shared publish lock and receipt. Sourced by deploy.sh for production uploads only.
web_deploy_lock() {
  local config="${OGM_ENV_DIR:-$HOME/.config/ogm/env}/web-deploy.env" tools configured_dir
  local -a lock_wait=(-n)
  if [[ "${1:-manual}" == nightly ]]; then lock_wait=(-w 900); fi
  if [[ -e "$config" || -L "$config" ]]; then
    tools=$(dirname "${BASH_SOURCE[0]}")
    configured_dir=$(node --input-type=module - "$tools/games-origin.mjs" "$config" <<'NODE'
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { readEnvValue } = await import(pathToFileURL(resolve(process.argv[2])));
process.stdout.write(readEnvValue(process.argv[3], 'OGM_EXECUTOR_DIR'));
NODE
    ) || return 1
    if [[ "$configured_dir" != /* || "${OGM_EXECUTOR_DIR:-$configured_dir}" != "$configured_dir" ]]; then
      printf 'deploy: set one absolute OGM_EXECUTOR_DIR in web-deploy.env for both manual and nightly deploys\n' >&2
      return 1
    fi
    OGM_EXECUTOR_DIR=$configured_dir
  fi
  OGM_EXECUTOR_DIR=${OGM_EXECUTOR_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/ogm/executor}
  if [[ "$OGM_EXECUTOR_DIR" != /* ]]; then
    printf 'deploy: OGM_EXECUTOR_DIR must be absolute\n' >&2
    return 1
  fi
  mkdir -p -- "$OGM_EXECUTOR_DIR" || return 1
  exec {web_deploy_fd}>>"$OGM_EXECUTOR_DIR/.web-deploy.lock" || return 1
  flock "${lock_wait[@]}" -E 75 "$web_deploy_fd" || {
    local status=$?
    printf 'deploy: could not lock app publishing (another app deploy may be running)\n' >&2
    return "$status"
  }
}

valid_web_deploy_receipt() {
  [[ "${1:-}" =~ ^[0-9]{1,10}$ ]] || return 1
  (($# == 1)) || { (($# == 3)) && [[ "$2" =~ ^[0-9a-f]{40}$ && "$3" =~ ^(uploading|pending|passed|failed)$ ]]; }
}

# Status 75 is an expected skip. The epoch-only format preserves the old Executor's time guard during cutover.
web_deploy_allowed() {
  local mode=$1 sha=$2 receipt="$OGM_EXECUTOR_DIR/.last-web-deploy" now today last_day epoch last_sha qa
  local -a last=()
  [[ -e "$receipt" ]] || return 0
  mapfile -t last < "$receipt" || return 1
  if ! valid_web_deploy_receipt "${last[@]}"; then
    report_attention 'invalid .last-web-deploy receipt; check Executor deploy state before publishing'
    return 1
  fi
  epoch=${last[0]}
  last_sha=${last[1]:-}
  qa=${last[2]:-}
  WEB_PREVIOUS_SHA=$last_sha
  if [[ "$qa" == uploading ]]; then
    report_attention "app deploy skipped: confirm the result of the previous upload ($last_sha) in Netlify history" || return 1
    return 75
  fi
  if [[ "$mode" == nightly && "$qa" =~ ^(pending|failed)$ ]]; then
    report_attention "nightly app deploy skipped: previous deploy $last_sha has post-deploy QA status $qa" || return 1
    return 75
  fi
  now=$(date +%s) || return 1
  today=$(TZ=America/Los_Angeles date -d "@$now" +%F) || return 1
  last_day=$(TZ=America/Los_Angeles date -d "@$epoch" +%F) || return 1
  if ((now - 10#$epoch < 20 * 60 * 60)) || [[ "$today" == "$last_day" ]]; then
    printf 'deploy: app already used its daily slot or ran within the last 20 hours\n'
    return 75
  fi
  if [[ "$mode" == nightly && "$sha" == "$last_sha" ]]; then
    printf 'deploy: core main is unchanged since the last app deploy\n'
    return 75
  fi
}

web_deploy_record() {
  local sha=$1 verdict=$2 epoch=${3:-} tmp
  if [[ -z "$epoch" ]]; then epoch=$(date +%s) || return 1; fi
  tmp=$(mktemp "$OGM_EXECUTOR_DIR/.last-web-deploy.XXXXXX") || return 1
  if ! printf '%s\n' "$epoch" "$sha" "$verdict" > "$tmp" ||
    ! mv -fT -- "$tmp" "$OGM_EXECUTOR_DIR/.last-web-deploy"; then
    rm -f -- "$tmp"
    return 1
  fi
}

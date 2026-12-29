#!/usr/bin/env bash

set -euo pipefail

usage() {
  printf 'usage: ogm-host-setup.sh [--dry-run|--stop]\n' >&2
  exit 64
}

mode=install
if [[ $# -gt 1 ]]; then
  usage
elif [[ $# -eq 1 ]]; then
  case "$1" in
    --dry-run) mode=dry-run ;;
    --stop) mode=stop ;;
    *) usage ;;
  esac
fi

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$script_dir" rev-parse --show-toplevel)
systemctl=${OGM_SYSTEMCTL:-systemctl}
config_home=${XDG_CONFIG_HOME:-$HOME/.config}
unit_dir=$config_home/systemd/user
ogm_config_dir=$HOME/.config/ogm
units=(ogm-api ogm-review-watchdog ogm-rooms ogm-games ogm-commit ogm-voice-host ogm-intake ogm-drive-sync ogm-mock-broker ogm-backup.timer ogm-asset-watch.timer ogm-pack-watch.timer ogm-core-bump.timer ogm-qa-new-game.timer ogm-qa-publish-review.timer ogm-qa-held-review.timer ogm-review-cards.timer ogm-qa-game-health.timer ogm-qa-game-health-retry.timer ogm-qa-catalogue-retry.timer ogm-qa-catalogue-full.timer ogm-qa-release-health.timer ogm-qa-screenshot-refresh.timer ogm-milestone-unblock.timer ogm-app-wake.path ogm-telemetry-listen)

api_sockets=(ogm-api.socket ogm-api-public.socket)

if [[ $mode == stop ]]; then
  # The host's owner switches this one on by hand (docs/ops/runbook.md, "Build changes from outside").
  [[ ! -f $unit_dir/ogm-outside-changes.timer ]] || units+=(ogm-outside-changes.timer)
  for socket in "${api_sockets[@]}"; do
    [[ ! -f $unit_dir/$socket ]] || units=("$socket" "${units[@]}")
  done
  "$systemctl" --user disable --now "${units[@]}"
  exit 0
fi

if [[ $mode == dry-run ]]; then
  printf 'Would create OGM config, data, state, and user-unit directories.\n'
  printf 'Would render OGM user units.\n'
  printf 'Would reload systemd and enable %s.\n' "${units[*]}"
  printf 'ogm-commit reads ~/.config/ogm/env/ogm-commit.env (copy services/commit/ops/ogm-commit.env.example).\n'
  exit 0
fi

# The user manager's PATH has no nvm/mise node, so every rendered service gets this node's directory (#1778).
node=${OGM_NODE:-$(type -P node || true)}
[[ $node == /* && -x $node ]] || {
  printf 'no node found: put node on PATH or set OGM_NODE to its absolute path\n' >&2
  exit 1
}
service_path=${node%/*}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

install -d -m 0700 "$ogm_config_dir" "$ogm_config_dir/env"
watch_env=$ogm_config_dir/env/asset-watch.env
[[ ! -L $watch_env ]] || { printf 'asset watcher credential must not be a symlink\n' >&2; exit 1; }
if [[ ! -e $watch_env ]]; then
  (umask 077; set -o noclobber; "$node" -e "process.stdout.write('OGM_ASSET_WATCH_TOKEN=' + require('node:crypto').randomBytes(32).toString('base64url') + '\\n')" > "$watch_env") ||
    [[ -s $watch_env ]] || exit 1
fi
[[ -s $watch_env ]] || { printf 'asset watcher credential file is empty\n' >&2; exit 1; }
chmod 0600 "$watch_env"
install -d -m 0700 \
  "$HOME/.local/share/ogm/data" \
  "$HOME/.local/share/ogm/blobs" \
  "$HOME/.local/share/ogm/games" \
  "$HOME/.local/share/ogm/repos" \
  "$HOME/.local/state/ogm"
install -d -m 0755 "$unit_dir"

escaped_repo=${repo//\\/\\\\}
escaped_repo=${escaped_repo//&/\\&}
escaped_repo=${escaped_repo//#/\\#}
# sed `a` text only treats backslashes specially; systemd needs %% for a literal %.
escaped_path=${service_path//%/%%}
escaped_path=${escaped_path//\\/\\\\}

# The API sockets need its ports, which live in api.env; without them the API binds its ports itself (#2377).
env_port() {
  local value
  [[ -f $ogm_config_dir/env/api.env ]] || return 0
  grep -qE "^[[:space:]]*$1[[:space:]]*=" "$ogm_config_dir/env/api.env" || return 0
  value=$(sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" "$ogm_config_dir/env/api.env" | tail -n 1)
  value=$(printf '%s' "$value" | sed 's/[[:space:]]*$//')
  if [[ $value == \"*\" || $value == \'*\' ]]; then value=${value:1:${#value}-2}; fi
  [[ $value =~ ^[0-9]{1,5}$ ]] || return 1
  value=$((10#$value))
  ((value >= 1 && value <= 65535)) || return 1
  printf '%s' "$value"
}
api_port=$(env_port OGM_API_PORT) || { printf 'invalid OGM_API_PORT in api.env\n' >&2; exit 1; }
public_api_port=$(env_port OGM_PUBLIC_API_PORT) || { printf 'invalid OGM_PUBLIC_API_PORT in api.env\n' >&2; exit 1; }
if [[ -n $api_port && $api_port == "$public_api_port" ]]; then
  printf 'API ports must differ in api.env\n' >&2
  exit 1
fi
sockets_changed=0
socket_ready=0
updater_file=$ogm_config_dir/api-socket-updater
[[ ! -L $updater_file ]] || { printf 'API socket updater path must not be a symlink\n' >&2; exit 1; }
auto_update_script=${OGM_AUTO_UPDATE_SCRIPT:-}
if [[ ! ${OGM_AUTO_UPDATE_SCRIPT+x} && -f $updater_file ]]; then
  IFS= read -r auto_update_script < "$updater_file" || true
fi
socket_reason="set OGM_API_PORT and OGM_PUBLIC_API_PORT in $ogm_config_dir/env/api.env"
if [[ -n $api_port && -n $public_api_port ]]; then
  socket_reason='install the API socket rollback guard and set OGM_AUTO_UPDATE_SCRIPT to the installed updater'
  if [[ $auto_update_script == /* && $auto_update_script != *$'\n'* && -f $auto_update_script ]] &&
    bash -n "$auto_update_script" 2>/dev/null &&
    patch --batch --fuzz=0 --forward --reverse --dry-run "$auto_update_script" \
      < "$repo/ops/patches/ogm-auto-update-api-socket-rollback.patch" > /dev/null 2>&1; then
    socket_ready=1
  fi
fi

# Do not stop a healthy API to move its ports. A controlled stop is needed if its running environment or an active
# socket still uses different ports; restoring those sockets with the new environment would fail the API's port guard.
if [[ $socket_ready -eq 1 ]]; then
  if "$systemctl" --user is-active --quiet ogm-api.service; then
    api_pid=$("$systemctl" --user show ogm-api.service -p MainPID --value)
    if [[ ! $api_pid =~ ^[1-9][0-9]*$ ]] || ! "$node" -e '
      try {
        const env = require("node:fs").readFileSync(`/proc/${process.argv[1]}/environ`, "utf8").split("\0");
        const get = (name) => env.find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1);
        if (Number(get("OGM_API_PORT")) !== Number(process.argv[2]) ||
            Number(get("OGM_PUBLIC_API_PORT")) !== Number(process.argv[3])) process.exit(1);
      } catch { process.exit(1); }
    ' "$api_pid" "$api_port" "$public_api_port"; then
      printf 'running API ports differ or cannot be verified; stop the API and sockets before changing ports\n' >&2
      exit 1
    fi
  fi
  for socket in "${api_sockets[@]}"; do
    [[ -f $unit_dir/$socket ]] || continue
    if "$systemctl" --user is-active --quiet "$socket"; then
      previous_port=$(sed -n 's/^ListenStream=127\.0\.0\.1:\([0-9]*\)$/\1/p' "$unit_dir/$socket" | tail -n 1)
      wanted_port=$api_port
      [[ $socket != ogm-api-public.socket ]] || wanted_port=$public_api_port
      if [[ $previous_port != "$wanted_port" ]]; then
        printf 'active API socket ports differ; stop the API and sockets before changing ports\n' >&2
        exit 1
      fi
    fi
  done
fi

# Remember the checked updater so normal setup runs repeat the guard check without another environment override.
if [[ $socket_ready -eq 1 ]]; then
  if [[ ! -f $updater_file || $(<"$updater_file") != "$auto_update_script" ]]; then
    temporary=$(mktemp "$ogm_config_dir/.api-socket-updater.XXXXXX")
    chmod 0600 "$temporary"
    printf '%s\n' "$auto_update_script" > "$temporary"
    mv -f -- "$temporary" "$updater_file"
  fi
elif [[ ${OGM_AUTO_UPDATE_SCRIPT+x} ]]; then
  rm -f -- "$updater_file"
fi

# If setup no longer has proof the updater can roll back, release any installed sockets before continuing.
if [[ $socket_ready -eq 0 ]]; then
  installed_sockets=()
  for socket in "${api_sockets[@]}"; do
    [[ ! -f $unit_dir/$socket ]] || installed_sockets+=("$socket")
  done
  if [[ ${#installed_sockets[@]} -gt 0 ]]; then
    "$systemctl" --user disable --now "${installed_sockets[@]}"
  fi
fi

unit_sources=("$repo"/ops/systemd/*)
[[ -e ${unit_sources[0]:-} ]] || {
  printf 'no unit files found under ops/systemd\n' >&2
  exit 1
}

for source in "${unit_sources[@]}"; do
  name=${source##*/}
  if [[ $name == *.socket ]]; then
    [[ $socket_ready -eq 1 ]] || {
      printf 'Skipped %s: %s; re-run setup\n' "$name" "$socket_reason"
      continue
    }
    units=("$name" "${units[@]}")
  fi
  destination=$unit_dir/$name
  temporary=$(mktemp "$unit_dir/.$name.XXXXXX")
  sed -e "s#@REPO@#$escaped_repo#g" -e "s#@OGM_API_PORT@#$api_port#g" -e "s#@OGM_PUBLIC_API_PORT@#$public_api_port#g" \
    -e "/^\[Service\]\$/a Environment=\"PATH=$escaped_path\"" "$source" > "$temporary"
  chmod 0644 "$temporary"

  if [[ -f $destination ]] && cmp -s "$temporary" "$destination"; then
    rm -f -- "$temporary"
  else
    mv -f -- "$temporary" "$destination"
    printf 'Installed %s\n' "$name"
    [[ $name != *.socket ]] || sockets_changed=1
  fi
done

"$systemctl" --user daemon-reload
# A running API still holds its ports, so a new, changed or inactive (an earlier run failed) socket can only bind once
# the API stops.
if [[ $socket_ready -eq 1 ]]; then
  for socket in "${api_sockets[@]}"; do
    "$systemctl" --user is-active --quiet "$socket" || sockets_changed=1
  done
fi
[[ $sockets_changed -eq 0 ]] || "$systemctl" --user stop ogm-api.service "${api_sockets[@]}"
if ! "$systemctl" --user enable --now "${units[@]}"; then
  if [[ $sockets_changed -eq 1 ]]; then
    if "$systemctl" --user disable --now "${api_sockets[@]}"; then
      "$systemctl" --user restart ogm-api.service || printf 'failed to restart API after socket activation failure\n' >&2
    else
      printf 'failed to release sockets after activation failure\n' >&2
    fi
  fi
  exit 1
fi
"$systemctl" --user list-units 'ogm-*' --no-pager

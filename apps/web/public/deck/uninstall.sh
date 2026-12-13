#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=apps/web/public/deck/common.sh
source "$script_dir/common.sh"

require_desktop
lock_state
trap restart_on_exit EXIT

remaining=0
for config_file in "$deck_state"/steam/*/config-path; do
  [[ -f $config_file ]] || continue
  steam_config=$(< "$config_file")
  if [[ ! -d $steam_config ]]; then
    printf 'Steam config is missing at %s. Restore that directory and rerun the uninstaller. The backup is at %s.\n' \
      "$steam_config" "${config_file%/*}" >&2
    remaining=1
    continue
  fi
  stop_steam
  if bash "$script_dir/shortcuts.sh" uninstall "$steam_config" "${config_file%/*}"; then
    rm -- "$config_file"
  else
    remaining=1
  fi
done

restore_chrome_udev
if (( remaining )); then
  die 'Some Steam shortcuts could not be restored. See the messages above. The Chrome override was restored.'
fi
printf 'The Open Game Maker shortcut has been removed. Google Chrome is still available.\n'

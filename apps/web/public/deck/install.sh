#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=apps/web/public/deck/common.sh
source "$script_dir/common.sh"

origin=${1:-}
origin_pattern='^https://([a-zA-Z0-9.-]+|\[[0-9a-fA-F:.]+\])(:[0-9]+)?/?$'
if [[ $# != 1 || ! $origin =~ $origin_pattern ]]; then
  die 'Download a new Open Game Maker installer from the app.'
fi

require_desktop
find_steam_account
lock_state
trap restart_on_exit EXIT

for helper in common.sh shortcuts.sh uninstall.sh; do
  atomic_copy "$script_dir/$helper" "$deck_state/$helper"
done

if ! flatpak info "$chrome_app" > /dev/null 2>&1; then
  printf 'Installing Google Chrome. This may take a few minutes.\n'
  flatpak --user remote-add --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo
  flatpak --user install --noninteractive -y flathub "$chrome_app"
fi

stop_steam
# Steam may have switched accounts while Chrome was installing.
find_steam_account
account_state=$deck_state/steam/$steam_account
mkdir -p -- "$account_state"
if [[ -f $account_state/config-path ]]; then
  [[ $(< "$account_state/config-path") == "$steam_config" ]] \
    || die 'Your Steam config moved. Run the uninstaller to find the previous configuration and its backup.'
else
  printf '%s\n' "$steam_config" > "$account_state/config-path.pending"
  mv -T -- "$account_state/config-path.pending" "$account_state/config-path"
fi

grant_chrome_udev
if ! bash "$script_dir/shortcuts.sh" install "$steam_config" "$origin" "$script_dir/art" "$account_state"; then
  rollback_chrome_udev
  die 'Could not update the Steam shortcut. Check the message above before trying again.'
fi
restart_steam=1

printf 'Open Game Maker is ready. Return to Gaming Mode and open it in Library → Non-Steam.\n'
printf 'To remove it from Desktop Mode, run bash "%s/uninstall.sh".\n' "$deck_state"

#!/usr/bin/env bash
# Install what browser tests need from Ubuntu:
#   browser-deps.sh <package dir> <browser>   a Playwright browser and its system packages
#   browser-deps.sh --apt <package>...        other system packages
# The runners' Azure mirror sometimes serves at 0.1 MB/s, and WebKit's 199 MB then took the job's whole 45 minutes (#3884).
# A normal install takes about 20 seconds, so the near mirror gets 90 and then the main Ubuntu mirror continues; apt keeps
# what is already downloaded. Every CI download of these packages goes through this script.
set -euo pipefail
apt="${OGM_APT_DIR:-/etc/apt}"

# Run an install command as root, and again on the main mirror if the near one is too slow.
bounded() {
  local what=$1
  shift
  local root=(sudo env "PATH=$PATH" DEBIAN_FRONTEND=noninteractive timeout -k 10)
  "${root[@]}" "${OGM_DEPS_SECONDS:-90}" "$@" && return
  echo "::warning::The system packages for $what did not install in time; trying the main Ubuntu mirror"
  grep -rlF azure.archive.ubuntu.com "$apt" | while IFS= read -r file; do
    sudo sed -i 's#azure\.archive\.ubuntu\.com#archive.ubuntu.com#g' "$file"
  done
  sudo dpkg --configure -a
  "${root[@]}" "${OGM_DEPS_RETRY_SECONDS:-900}" "$@"
}

if [[ "$1" == --apt ]]; then
  shift
  # A mirror switch needs the new mirror's package lists, so the retry can update as well as install.
  bounded "$*" bash -c 'apt-get install -y --no-install-recommends "$@" || { apt-get update && apt-get install -y --no-install-recommends "$@"; }' apt "$@"
else
  playwright="$(cd "$1" && pwd)/node_modules/.bin/playwright"
  bounded "$2" "$playwright" install-deps "$2"
  "$playwright" install "$2"
fi

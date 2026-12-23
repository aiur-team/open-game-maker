#!/usr/bin/env bash
# Install a Playwright browser and its system packages: browser-deps.sh <package dir> <browser>.
# The runners' Azure mirror sometimes serves at 0.1 MB/s, and WebKit's 199 MB then took the job's whole 45 minutes. So the
# packages get a few minutes, and then the main Ubuntu mirror continues; apt keeps what is already downloaded.
set -euo pipefail
playwright="$(cd "$1" && pwd)/node_modules/.bin/playwright"
apt="${OGM_APT_DIR:-/etc/apt}"
deps() { sudo env "PATH=$PATH" DEBIAN_FRONTEND=noninteractive timeout -k 10 "$1" "$playwright" install-deps "$2"; }

if ! deps "${OGM_DEPS_SECONDS:-240}" "$2"; then
  echo "::warning::The system packages for $2 did not install in time; trying the main Ubuntu mirror"
  grep -rlF azure.archive.ubuntu.com "$apt" | while IFS= read -r file; do
    sudo sed -i 's#azure\.archive\.ubuntu\.com#archive.ubuntu.com#g' "$file"
  done
  sudo dpkg --configure -a
  deps "${OGM_DEPS_RETRY_SECONDS:-900}" "$2"
fi
"$playwright" install "$2"

#!/usr/bin/env bash
# Serves browsers to `gm qa inputs` on another computer, and stops within seconds when somebody plays here: Safari's
# engine in a container, and this computer's own Chromium with its graphics card, which a container does not get.
# It listens on this computer only: the other one comes in over SSH (ogm-webkit-tunnel.service).
#
# OGM_WEBKIT_PATH        the secret path: / and at least 32 letters or digits
# OGM_WEBKIT_CPUS        the processors each may use (default 0-3)
# OGM_WEBKIT_PAUSE_FILE  optional: it stays off while this file exists
set -euo pipefail
cd "$(dirname "$0")"
[[ ${OGM_WEBKIT_PATH:-} =~ ^/[A-Za-z0-9]{32,}$ ]] || { echo 'OGM_WEBKIT_PATH needs / and 32 letters or digits' >&2; exit 64; }
export OGM_WEBKIT_PATH
name=ogm-webkit-server
cpus=${OGM_WEBKIT_CPUS:-0-3}

playing() {
  pgrep -f 'SteamLaunch AppId=' >/dev/null || pgrep '\.(exe|ex|e)$' >/dev/null || [[ -e ${OGM_WEBKIT_PAUSE_FILE:-/nonexistent} ]]
}

export PLAYWRIGHT_BROWSERS_PATH=$PWD/browsers
version=$(sed -n 's/^RUN npm install --global playwright@//p' Dockerfile)
npm install --no-save --no-audit --no-fund --prefix . "playwright@$version" >/dev/null
node node_modules/playwright/cli.js install --only-shell chromium >/dev/null
for shell in browsers/chromium_headless_shell-*/*/chrome-headless-shell; do
  [[ -e $shell.real ]] || mv "$shell" "$shell.real"
  cp chromium.sh "$shell"
done
docker build --quiet --tag "$name" . >/dev/null

chromium=
stop() {
  docker rm --force "$name" >/dev/null 2>&1 || true
  # On a plain TERM it closes its browser and serves the next one. A browser goes when its server is gone.
  [[ -z $chromium ]] || kill -KILL "$chromium" 2>/dev/null || true
  chromium=
}
trap 'stop; kill $(jobs -p) 2>/dev/null || true' EXIT
trap 'exit 0' INT TERM
stop
node switch.mjs &
switch=$!
while kill -0 "$switch" 2>/dev/null; do
  if playing; then
    stop
  else
    if [[ -z $(docker ps --quiet --filter "name=^$name\$") ]]; then
      docker run --detach --rm --init --name "$name" --publish 127.0.0.1:9325:9323 --env OGM_WEBKIT_PATH \
        --ipc=private --shm-size 1g --cpuset-cpus "$cpus" --memory 6g --memory-swap 6g --pids-limit 1024 \
        --cap-drop ALL --security-opt no-new-privileges "$name" >/dev/null || sleep 10
    fi
    if [[ -z $chromium ]] || ! kill -0 "$chromium" 2>/dev/null; then
      taskset --cpu-list "$cpus" node node_modules/playwright/cli.js run-server --host 127.0.0.1 --port 9324 \
        --max-clients 1 --path "$OGM_WEBKIT_PATH" >/dev/null &
      chromium=$!
    fi
  fi
  sleep 2 &
  wait $!
done
exit 1

#!/usr/bin/env bash
# Serves Safari's engine to `gm qa inputs` on another computer, and stops within seconds when somebody plays here.
#
# OGM_WEBKIT_LISTEN      the private network's address and port to listen on, such as 100.64.0.7:9323
# OGM_WEBKIT_PATH        the secret path: / and at least 32 letters or digits
# OGM_WEBKIT_CPUS        the processors it may use (default 0-3)
# OGM_WEBKIT_PAUSE_FILE  optional: it stays off while this file exists
set -euo pipefail
cd "$(dirname "$0")"
: "${OGM_WEBKIT_LISTEN:?}"
[[ ${OGM_WEBKIT_LISTEN%:*} =~ ^[0-9.]+$ && ${OGM_WEBKIT_LISTEN%:*} != 0.0.0.0 ]] || { echo 'OGM_WEBKIT_LISTEN needs one private address' >&2; exit 64; }
[[ ${OGM_WEBKIT_PATH:-} =~ ^/[A-Za-z0-9]{32,}$ ]] || { echo 'OGM_WEBKIT_PATH needs / and 32 letters or digits' >&2; exit 64; }
export OGM_WEBKIT_PATH
name=ogm-webkit-server

playing() {
  pgrep -f 'SteamLaunch AppId=' >/dev/null || pgrep '\.(exe|ex|e)$' >/dev/null || [[ -e ${OGM_WEBKIT_PAUSE_FILE:-/nonexistent} ]]
}
stop() { docker rm --force "$name" >/dev/null 2>&1 || true; }

docker build --quiet --tag "$name" . >/dev/null
trap stop EXIT
trap 'exit 0' INT TERM
stop
while true; do
  if playing; then
    stop
  elif [[ -z $(docker ps --quiet --filter "name=^$name\$") ]]; then
    docker run --detach --rm --init --name "$name" --publish "$OGM_WEBKIT_LISTEN:9323" --env OGM_WEBKIT_PATH \
      --ipc=private --shm-size 1g --cpuset-cpus "${OGM_WEBKIT_CPUS:-0-3}" --memory 6g --memory-swap 6g --pids-limit 1024 \
      --cap-drop ALL --security-opt no-new-privileges "$name" >/dev/null || sleep 10
  fi
  sleep 2 &
  wait $!
done

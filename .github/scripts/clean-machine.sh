#!/usr/bin/env bash
# Proves the install for outside developers: a container with only Node and git goes from the install command to a
# running game with its tests green, using nothing of this checkout but gm.tgz and SHA256SUMS.
#
#   node packages/core-release/dist/bin.js files --root . --out <dir>
#   .github/scripts/clean-machine.sh <dir> [3d|2d|multiplayer]...
set -euo pipefail
release=$(cd "${1:?usage: clean-machine.sh <folder with gm.tgz> [engine]...}" && pwd)
shift
[[ $# -gt 0 ]] || set -- 3d 2d
image=ogm-clean-machine
# CLEAN_MACHINE_BASE: another Node image, for a network that cannot reach the Debian archive (node:24 has git already).
docker build --quiet --build-arg "BASE=${CLEAN_MACHINE_BASE:-node:24-slim}" --tag "$image" - >/dev/null <<'DOCKERFILE'
ARG BASE
FROM $BASE
RUN command -v git >/dev/null || { apt-get update -qq && apt-get install -yqq --no-install-recommends git ca-certificates >/dev/null; }
# "Only Node and git": the image's other package managers would hide a step the instructions forgot.
RUN rm -rf /opt/yarn* /usr/local/bin/{yarn,yarnpkg,corepack} /usr/local/lib/node_modules/corepack
DOCKERFILE

# CLEAN_MACHINE_DOCKER_ARGS: extra `docker run` options, for a network that needs a proxy.
# shellcheck disable=SC2086
docker run --rm -i --volume "$release:/release:ro" ${CLEAN_MACHINE_DOCKER_ARGS:-} "$image" bash -s -- "$@" <<'MACHINE'
set -euo pipefail
(cd /release && sha256sum --check SHA256SUMS)
npm install --global --no-fund --no-audit /release/gm.tgz
gm help >/dev/null
cd "$HOME"
for engine in "$@"; do
  echo "== $engine"
  gm start "game-$engine" --engine "$engine" | tee start.txt
  # Do what it says, in its order; `pnpm dev` keeps running, so it goes last and in the background.
  sed -n '/^next:/,/^read:/s/^  //p' start.txt >steps.txt
  grep -q '^pnpm dev$' steps.txt
  while read -r step <&3; do
    echo "\$ $step"
    if [[ $step == 'pnpm dev' ]]; then
      pnpm dev >dev.log 2>&1 &
    else
      eval "$step"
    fi
  done 3<steps.txt
  url=
  for _ in $(seq 60); do
    url=$(sed 's/\x1b\[[0-9;]*m//g' dev.log | grep -om1 'http://127.0.0.1:[0-9]*' || true)
    [[ -z $url ]] || break
    sleep 1
  done
  [[ -n $url ]] || { cat dev.log; exit 1; }
  node -e '
    const base = process.argv[1];
    const get = async (path) => {
      const response = await fetch(new URL(path, base));
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      return response.text();
    };
    const entry = /<script[^>]+src="([^"]*src\/[^"]+)"/u.exec(await get("/"))?.[1];
    if (!entry) throw new Error("the page loads no game");
    await get(entry);
    console.log(`the game answers at ${base}, entry ${entry}`);
  ' --input-type=module "$url"
  kill %% && wait || true
  pnpm run typecheck
  pnpm run lint
  pnpm run build
  gm start | grep '^opened'
  cd "$HOME"
done
MACHINE

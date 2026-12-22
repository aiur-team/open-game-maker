#!/usr/bin/env bash
# Lend this machine's browser to `gm qa multiplayer --player-browser` on another tailnet machine.
# Usage, from an installed core checkout at the same commit: bash skills/gm-qa-multiplayer/player-browser.sh [minutes]
# It listens on this machine's tailnet address only, on a random path, and stops by itself. Whoever has the printed
# address can drive the browser, so hand it over privately and never put it in an issue or a log.
set -euo pipefail
umask 077
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
config=$(mktemp)
trap 'rm -f "$config"' EXIT
node -e '
const rules = ["makeopen.games", "*.makeopen.games", "*.netlify.app"].map((host) => `MAP ${host} ~NOTFOUND`).join(", ");
console.log(JSON.stringify({
  headless: true,
  host: process.argv[1],
  port: 9444,
  wsPath: `/${crypto.randomUUID()}`,
  args: ["--use-angle=gl-egl", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio", "--disable-quic",
    "--disable-features=LocalNetworkAccessChecks", `--host-resolver-rules=${rules}`],
}));' "$(tailscale ip -4 | head -1)" >"$config"
timeout "${1:-90}m" "$root/packages/gm-verify/node_modules/.bin/playwright" launch-server --browser chromium --config "$config"

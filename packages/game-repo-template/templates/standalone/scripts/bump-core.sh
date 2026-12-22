#!/usr/bin/env bash
# Moves this game's core pin. STACK is a built core checkout at the target commit.
set -euo pipefail
core=${1:?usage: scripts/bump-core.sh <40-character core sha>}
cd "$(dirname "$0")/.."
exec node "${STACK:?STACK is the core checkout}/packages/game-repo-template/dist/bump-standalone.js" "$core" "$PWD"

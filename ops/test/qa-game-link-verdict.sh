#!/usr/bin/env bash
# How the health check counts what the game's link showed (#3766): a dead link is the game's failure, also when the API
# refused it, and a slow host or a server that is down is not.
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

verdict=$(node --input-type=module - "$repo/ops/bin/game-health-infrastructure.ts" <<'JS'
const { frameStarved, healthInfrastructure } = await import(process.argv[2]);
const dead = 'the link to the game shows Try again';
const stalled = 'the link to the game did not reach a ready first frame';
const starved = 'inconclusive: host frame control failed or fell below 20 fps';
const infrastructure = (...failures) => healthInfrastructure(failures, false, () => false);
console.log(
  [
    infrastructure(dead, 'HTTP 403 https://app.example.test/api/v1/games/g1/published'),
    infrastructure(dead, 'HTTP 404 https://app.example.test/api/v1/games/g1/published'),
    infrastructure(dead, 'HTTP 503 https://app.example.test/api/v1/games/g1/published'),
    infrastructure('the shell shows Try again', 'HTTP 403 https://app.example.test/api/v1/games/g1/published'),
    frameStarved([stalled, starved]),
    frameStarved([stalled]),
    frameStarved([dead, starved]),
  ].join(' '),
);
JS
)
assert_eq 'false false true true true false false' "$verdict" 'a dead link, a refused link, a server and a slow host'
printf 'qa-game-link-verdict: ok\n'

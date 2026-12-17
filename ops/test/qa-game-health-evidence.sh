#!/usr/bin/env bash
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
node --input-type=module - "$repo" <<'JS'
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const { verifiedGameFault } = await import(pathToFileURL(`${process.argv[2]}/ops/bin/game-health-infrastructure.ts`));
const key = { game: 'g', build: 'b', release: 'r', role: 'player', device: 'iphone' };
const base = { gameId: 'g', buildId: 'b', role: 'player', actualRole: 'player', observedReleaseIds: ['r'] };
const unrelated = 'HTTP 403 https://analytics.example/collect';
assert.equal(verifiedGameFault({ ...base, observedBuild: 'b', observedBuildMatches: true, buildDocumentLoaded: true,
  failures: ['manifest names no play tap path', unrelated] }, key), true, 'a loaded invalid manifest remains a game fault');
assert.equal(verifiedGameFault({ ...base, missingBuildFiles: ['index.html'], failures: [unrelated] }, key), true,
  'an attested missing build file remains a game fault');
assert.equal(verifiedGameFault({ ...base, observedReleaseIds: ['other'], missingBuildFiles: ['index.html'],
  failures: [unrelated] }, key), false, 'a different release cannot supply evidence');
const maker = { ...key, role: 'maker' };
assert.equal(verifiedGameFault({ ...base, role: 'maker', actualRole: 'maker', observedReleaseIds: [],
  observedBuild: 'b', observedBuildMatches: true, buildDocumentLoaded: true,
  failures: ['manifest names no play tap path', unrelated] }, maker), true,
  'maker evidence uses the verified build even without a player release observation');
JS
printf 'qa-game-health-evidence: ok\n'

#!/usr/bin/env bash
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
scratch=$(mktemp -d)
cleanup() {
  rm -f -- "$scratch"/env/qa-health-player.env "$scratch"/state/game-health-results/*
  rmdir -- "$scratch"/env "$scratch"/state/game-health-results "$scratch"/state "$scratch" 2>/dev/null || true
}
trap cleanup EXIT
export OGM_QA_ROOT=$scratch/state OGM_ENV_DIR=$scratch/env
mkdir -p "$OGM_ENV_DIR"
node --input-type=module - "$repo" <<'JS'
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { HealthState } = await import(pathToFileURL(`${process.argv[2]}/ops/bin/game-health-state.ts`));
const path = `${process.env.OGM_ENV_DIR}/qa-health-player.env`;
const write = (email, cookie) => writeFileSync(path, `OGM_QA_SESSION_EMAIL=${email}\nOGM_QA_SESSION_COOKIE=${cookie}\n`, { mode: 0o600 });
const key = { game: 'g', build: 'b', release: '', role: 'player', device: 'iphone' };
write('player@example.test', 'first');
const state = new HealthState(`${'1'.repeat(40)} ${'2'.repeat(40)} ${'3'.repeat(40)}`);
state.save(key, { status: 'no-access', sessionHash: 'a'.repeat(64) });
write('player@example.test', 'renewed');
assert.equal(state.result(key)?.status, 'no-access', 'a renewed cookie for the same account reuses its result');
write('other@example.test', 'replacement');
assert.equal(state.result(key), undefined, 'a different account invalidates the cached result');
JS
printf 'qa-game-health-session-cache: ok\n'

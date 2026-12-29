#!/usr/bin/env bash
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
scratch=$(mktemp -d)
cleanup() {
  rm -f -- "$scratch"/*.sqlite "$scratch"/state/game-health-results/*
  rmdir -- "$scratch/state/game-health-results" "$scratch/state" "$scratch" 2>/dev/null || true
}
trap cleanup EXIT
export OGM_QA_ROOT=$scratch/state OGM_ENV_DIR=$scratch/env
node --input-type=module - "$repo" "$scratch" <<'JS'
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const [repo, scratch] = process.argv.slice(2);
const { healthRows } = await import(pathToFileURL(`${repo}/ops/bin/game-health-inventory.ts`));
const { HealthState } = await import(pathToFileURL(`${repo}/ops/bin/game-health-state.ts`));
const path = `${scratch}/full.sqlite`;
const db = new DatabaseSync(path);
db.exec(`
  create table games (id text, slug text, visibility text, delisted_at text, release_state text,
    published_release_id text);
  create table branches (game_id text, name text, latest_build_id text);
  create table builds (id text, game_id text, status text, artifact text);
  create table releases (id text, game_id text, build_id text, snapshot_id text);
  create table override_snapshots (id text, game_id text, build_id text);
  create table app_meta (key text, value text);
  create table user (id text, email text);
  create table game_access (game_id text, email text, access text);
  create table game_grants (game_id text, user_id text);
  create table game_early_access (game_id text, user_id text);
  insert into games (id, slug, visibility, delisted_at, release_state, published_release_id) values
    ('listed', 'listed', 'listed', null, 'released', 'r1'),
    ('private', 'private', 'private', null, 'released', 'rp'),
    ('legacy', 'legacy', 'private', null, 'released', null),
    ('failed', 'failed', 'listed', null, 'released', 'rf'),
    ('bad-snapshot', 'bad-snapshot', 'listed', null, 'released', 'rs'),
    ('soon', 'soon', 'listed', null, 'coming_soon', null),
    ('test', 'qa-test', 'listed', null, 'released', null),
    ('delisted', 'delisted', 'listed', '2026-01-01', 'released', null);
  insert into branches values
    ('listed', 'main', 'new'), ('private', 'main', 'pnew'), ('legacy', 'main', 'legacy-build'),
    ('failed', 'main', 'fmain'), ('bad-snapshot', 'main', 'smain');
  insert into builds values
    ('old', 'listed', 'tested', 'present'), ('new', 'listed', 'tested', 'present'),
    ('pold', 'private', 'tested', 'present'), ('pnew', 'private', 'tested', 'present'),
    ('legacy-build', 'legacy', 'tested', 'present'),
    ('fold', 'failed', 'tested', 'present'), ('fmain', 'failed', 'tested', 'present'),
    ('sold', 'bad-snapshot', 'tested', 'present'), ('smain', 'bad-snapshot', 'tested', 'present');
  insert into override_snapshots values
    ('s1', 'listed', 'old'), ('sp', 'private', 'pold'), ('sf', 'failed', 'fold'),
    ('ss', 'bad-snapshot', 'smain');
  insert into releases values
    ('r1', 'listed', 'old', 's1'), ('r2', 'listed', 'old', 's1'), ('rp', 'private', 'pold', 'sp'),
    ('rf', 'failed', 'fold', 'sf'), ('rs', 'bad-snapshot', 'sold', 'ss');
  insert into app_meta values ('game-failed-release:rf', 'failed');
`);
const row = (game, gate = false) => {
  const { roles, ...rest } = healthRows(path, gate, game).rows[0];
  return rest;
};
assert.deepEqual(row('listed'), { id: 'listed', slug: 'listed', build: 'old', releaseId: 'r1' },
  'a listed player follows the rolled-back release when both gates are off');
assert.deepEqual(row('private'), { id: 'private', slug: 'private', build: 'pnew', releaseId: null },
  'a private player still follows main and does not claim a different release');
assert.deepEqual(row('legacy'), { id: 'legacy', slug: 'legacy', build: 'legacy-build', releaseId: null },
  'a legacy game without a release still follows main');
assert.equal(row('failed').build, 'fmain', 'a failed release cannot override main');
assert.equal(row('bad-snapshot').build, 'smain', 'a release with an unrelated snapshot cannot override main');
assert.equal(row('private', true).build, 'pold', 'the release gate serves the release for private games');
assert.equal(row('legacy', true).build, null, 'the release gate requires a release');
assert.equal(row('bad-snapshot', true).build, null, 'the release gate requires a matching snapshot');
assert.equal(row('bad-snapshot', true).repairBuild, 'sold', 'a broken serving release retains its build for repair');
assert.equal(healthRows(path, true, 'bad-snapshot', 'sold').rows[0].repairBuild, 'sold',
  'a targeted missing artifact is not treated as a superseded build');
db.exec("alter table games add column test integer not null default 0; update games set test = 1 where id = 'private'");
assert(!healthRows(path, false).rows.some(({ slug }) => slug === 'private'), 'a sweep skips a game marked test');
assert(healthRows(path, false).rows.some(({ slug }) => slug === 'legacy'), 'a sweep keeps other private games');
assert.equal(row('private').build, 'pnew', 'a game marked test can still be checked by name');
assert.deepEqual(healthRows(path, false, 'private').rows[0].roles, ['player', 'maker', 'admin'],
  'a game marked test is checked with every account');
db.exec('update games set test = 0');
db.exec("update builds set artifact = 'missing' where id = 'pnew'");
assert.equal(row('private').repairBuild, 'pnew', 'a private game reports its unavailable main build, not a stale release');
db.exec("update builds set artifact = 'present' where id = 'pnew'");
assert.equal(row('listed', false).releaseId, 'r1');
db.exec("update branches set latest_build_id = 'pold' where game_id = 'private'");
assert.equal(row('private').releaseId, 'rp', 'a private game records the matching serving release');
db.exec("update branches set latest_build_id = 'pnew' where game_id = 'private'");
assert.equal(healthRows(path, false, 'listed', 'old').rows[0].build, 'old',
  'a targeted check accepts the rollback build');
assert.match(healthRows(path, false, 'listed', 'new').deferred, /superseded/,
  'a targeted check skips the newer main build when it is not served');
assert.match(healthRows(path, false, 'soon').deferred, /coming-soon/);
assert.equal(healthRows(path, false).rows.length, 5, 'coming-soon, QA and delisted games are excluded');

const state = new HealthState('1'.repeat(40) + ' ' + '2'.repeat(40));
const key = (value) => ({ game: value.id, build: value.build, release: value.releaseId || '', role: 'player', device: 'iphone' });
const before = row('listed');
state.save(key(before), { status: 'passed', sessionHash: 'a'.repeat(64) });
assert.equal(state.needsWork(key(before)), false);
db.exec("update games set published_release_id = 'r2' where id = 'listed'");
const after = row('listed');
assert.equal(after.build, before.build);
assert.equal(after.releaseId, 'r2');
assert.equal(state.needsWork(key(after)), true, 'a new release of the same build needs a new check');

for (const [update, reset, message] of [
  ["update builds set status = 'building' where id = 'old'", "update builds set status = 'tested' where id = 'old'", 'untested'],
  ["update builds set artifact = 'gc' where id = 'old'", "update builds set artifact = 'present' where id = 'old'", 'missing artifact'],
  ["insert into app_meta values ('game-release-check:old', 'failed')", "delete from app_meta where key = 'game-release-check:old'", 'failed build check'],
]) {
  db.exec(update);
  assert.equal(row('listed').build, 'new', `${message} release cannot override main`);
  assert.equal(row('listed', true).build, null, `${message} release is unavailable with the gate on`);
  db.exec(reset);
}
db.close();

const legacyPath = `${scratch}/legacy.sqlite`;
const legacy = new DatabaseSync(legacyPath);
legacy.exec(`
  create table games (id text, slug text, delisted_at text, release_state text);
  create table branches (game_id text, name text, latest_build_id text);
  create table builds (id text, game_id text);
  insert into games values ('g', 'legacy', null, 'released');
  insert into branches values ('g', 'main', 'b');
  insert into builds values ('b', 'g');
`);
legacy.close();
const roles = ['player', 'maker', 'admin'];
assert.deepEqual({ ...healthRows(legacyPath, false).rows[0] }, { id: 'g', slug: 'legacy', build: 'b', releaseId: null, roles },
  'a minimal pre-release schema continues to work');

const gatedPath = `${scratch}/gated.sqlite`;
const gated = new DatabaseSync(gatedPath);
gated.exec(`
  create table games (id text, slug text, delisted_at text, release_state text, published_release_id text);
  create table releases (id text, game_id text, build_id text);
  create table builds (id text, game_id text);
  insert into games values ('g', 'gated', null, 'released', 'r');
  insert into releases values ('r', 'g', 'b');
  insert into builds values ('b', 'g');
`);
gated.close();
assert.deepEqual({ ...healthRows(gatedPath, true).rows[0] }, { id: 'g', slug: 'gated', build: 'b', releaseId: 'r', roles },
  'the minimal gated test schema continues to work');
process.stdout.write('qa-game-health-inventory: ok\n');
JS

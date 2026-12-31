import { isFitShortCode } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { buildOfCode, buildPath } from '../src/short-codes/builds.js';
import { derivedShortCode } from '../src/short-codes/codes.js';
import { ensureMainBranch } from '../src/design/store.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const user = (name: string): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  email: `${name}@example.com`,
  displayName: name,
  platformRole: 'none',
  capability: 'player',
});
const owner: TestUser = { ...user('owner'), capability: 'creator' };
const friend = user('friend');
const stranger = user('stranger');
const createdAt = '2026-11-01T00:00:00.000Z';

function addBuild(deps: ReturnType<typeof makeDeps>, gameId: string, id: string, at = createdAt) {
  deps.db
    .insert(schema.builds)
    .values({
      id,
      gameId,
      branchId: ensureMainBranch(deps.sqlite, gameId).id,
      gitSha: 'a'.repeat(40),
      sdkVersion: '1.0.0',
      saveSchemaVersion: 1,
      achievementCatalogHash: 'b'.repeat(64),
      status: 'tested',
      artifact: 'present',
      artifactPath: '/nowhere',
      createdAt: at,
    })
    .run();
}

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [owner, friend, stranger]);
  for (const [id, slug] of [
    ['g-1', 'castle-game'],
    ['g-2', 'other-game'],
  ] as const)
    deps.db
      .insert(schema.games)
      .values({
        id,
        slug,
        ownerId: owner.userId,
        title: slug,
        visibility: 'private',
        repoVisibility: 'private',
        createdAt,
      })
      .run();
  deps.db.insert(schema.gameEarlyAccess).values({ gameId: 'g-1', userId: friend.userId }).run();
  addBuild(deps, 'g-1', 'build_one');
  addBuild(deps, 'g-1', 'build_two');
  addBuild(deps, 'g-2', 'build_three');
  const { app } = await makeApp(deps);
  const open = (path: string, who: TestUser | null = friend, address = '198.51.100.8') =>
    app.request(`/api/v1/games/resolve/${path}`, {
      headers: { ...(who ? asUser(who.userId) : {}), 'x-forwarded-for': address },
    });
  return { deps, open };
}

const code = derivedShortCode;

it('gives a build the same code everywhere, without storing it', () => {
  // The studio and production keep their own databases, so this value may never change.
  expect(code('build_one')).toBe('2219z2');
  const codes = Array.from({ length: 2_000 }, (_, index) => code(`build_${index}`));
  expect(codes.every(isFitShortCode)).toBe(true);
  expect(new Set(codes).size).toBeGreaterThan(1_990);
});

it('names exactly the build of the link, however its code is typed', async () => {
  const { open } = await setup();
  for (const typed of [code('build_two'), code('build_two').toUpperCase()]) {
    const answer = await open(`castle-game/builds/${typed}`);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ gameId: 'g-1', buildId: 'build_two' });
  }
});

it('opens nothing to somebody who may not play the game, and no build of another game', async () => {
  const { open } = await setup();
  const path = `castle-game/builds/${code('build_one')}`;
  expect((await open(path, null)).status).toBe(401);
  expect((await open(path, stranger)).status).toBe((await open('castle-game', stranger)).status);
  expect((await open(path, stranger)).status).toBe(403);
  expect((await open(`castle-game/builds/${code('build_three')}`)).status).toBe(404);
  expect((await open(`no-game/builds/${code('build_one')}`)).status).toBe(404);
});

it('takes no code after ten wrong ones in an hour, by account and by address', async () => {
  const { open } = await setup();
  const right = `castle-game/builds/${code('build_one')}`;
  for (let tries = 0; tries < 10; tries += 1) expect((await open('castle-game/builds/00bb00')).status).toBe(404);
  expect((await open(right)).status).toBe(429);
  expect((await open(right, friend, '203.0.113.9')).status).toBe(429);
  expect((await open(right, owner)).status).toBe(429);
  expect((await open(right, owner, '203.0.113.9')).status).toBe(200);
});

it('keeps the code of the older build when two have the same one', async () => {
  const { deps } = await setup();
  const game = { id: 'g-1', slug: 'castle-game' };
  const seen = new Map<string, string>();
  let pair: [string, string] | undefined;
  for (let index = 0; !pair; index += 1) {
    const id = `build_same_${index}`;
    const first = seen.get(code(id));
    if (first) pair = [first, id];
    seen.set(code(id), id);
  }
  addBuild(deps, 'g-1', pair[1], '2026-11-03T00:00:00.000Z');
  expect(buildPath(deps, game, pair[1])).toBe(`/castle-game/build/${code(pair[1])}`);
  addBuild(deps, 'g-1', pair[0], '2026-11-02T00:00:00.000Z');
  expect(buildOfCode(deps, 'g-1', code(pair[1]))).toBe(pair[0]);
  expect(buildPath(deps, game, pair[1])).toBeUndefined();
  expect(buildPath(deps, { id: 'g-1', slug: null }, 'build_one')).toBeUndefined();
});

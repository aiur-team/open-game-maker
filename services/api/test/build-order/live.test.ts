import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { liveCommits } from '../../src/build-order/live.js';
import { makeDeps } from '../helpers.js';

const ids = { owner: 'owner', game: 'game' };
const AT = '2026-12-21T21:00:00.000Z';
/** The main branch, oldest commit first. */
const MAIN = ['a', 'b', 'c', 'd', 'e'];
const LANDED = ['d', 'b', 'c'].map((commit) => ({
  commit,
  branch: 'main',
  at: `2026-12-2${MAIN.indexOf(commit)}T00:00:00Z`,
}));

function setup() {
  const deps = makeDeps();
  const game = { id: ids.game, ownerId: ids.owner, title: 'Game', slug: 'game', githubOwner: 'o', githubRepo: 'r' };
  deps.db
    .insert(schema.games)
    .values({ ...game, visibility: 'private', repoVisibility: 'private', createdAt: AT })
    .run();
  deps.db
    .insert(schema.branches)
    .values({
      id: 'main',
      gameId: ids.game,
      name: 'main',
      gitRef: 'main',
      status: 'active',
      createdBy: ids.owner,
      createdAt: AT,
    })
    .run();
  for (const commit of MAIN)
    deps.db
      .insert(schema.builds)
      .values({
        id: `build-${commit}`,
        gameId: ids.game,
        branchId: 'main',
        gitSha: commit,
        sdkVersion: '1',
        saveSchemaVersion: 0,
        achievementCatalogHash: 'none',
        status: 'tested',
        artifact: 'present',
        artifactPath: commit,
        createdAt: AT,
      })
      .run();
  const play = (commit: string) =>
    deps.db
      .update(schema.branches)
      .set({ latestBuildId: `build-${commit}` })
      .run();
  const contains = vi.fn(
    async (_repo: string, commit: string, head: string) => MAIN.indexOf(commit) <= MAIN.indexOf(head),
  );
  const live = async (runner: object = { contains }) => {
    const found = await liveCommits(deps, runner, 'o/r', ids.game, LANDED);
    return found && [...found].sort();
  };
  return { play, contains, live };
}

it('calls live only what the version being played contains, also after going back to an older one', async () => {
  const { play, live } = setup();
  play('c');
  expect(await live()).toEqual(['b', 'c']);
  play('e');
  expect(await live()).toEqual(['b', 'c', 'd']);
  play('b');
  expect(await live()).toEqual(['b']);
  play('a');
  expect(await live()).toEqual([]);
});

it('says nothing without a version, or when GitHub does not compare', async () => {
  const { play, live, contains } = setup();
  expect(await live()).toBeUndefined();
  play('c');
  expect(await live({})).toBeUndefined();
  contains.mockRejectedValueOnce(new Error('no answer'));
  expect(await live()).toBeUndefined();
});

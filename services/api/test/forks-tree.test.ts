import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { recordReleaseCheck } from '../src/releases/release-check-store.js';
import { fork, releaseId, snapshotId, world } from './forks-fixtures.js';
import { asUser, installUsers } from './helpers.js';
import { ids, now } from './release-fixtures.js';

function addReleases(deps: Awaited<ReturnType<typeof world>>['deps'], game: { id: string }, build: { id: string }) {
  const branch = deps.db
    .select()
    .from(schema.branches)
    .where(and(eq(schema.branches.gameId, game.id), eq(schema.branches.name, 'main')))
    .get()!;
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: 'fork-snapshot',
      gameId: game.id,
      branchId: branch.id,
      buildId: build.id,
      headRev: 0,
      sha256: 'f'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      foldSha: 'a'.repeat(40),
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: 'fork-release',
      gameId: game.id,
      seq: 1,
      version: '1.0.0',
      buildId: build.id,
      snapshotId: 'fork-snapshot',
      gitTag: 'fork/v1',
      kind: 'publish',
      changelogJson: JSON.stringify({ summary: 'Night changes', items: [{ kind: 'add', text: 'Lantern pickups' }] }),
      publishedBy: 'fork-maker',
      publishedAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: 'main-release-2',
      gameId: ids.game,
      seq: 2,
      version: '2.0.0',
      buildId: ids.build,
      snapshotId,
      gitTag: 'main/v2',
      kind: 'publish',
      changelogJson: JSON.stringify({ summary: 'Boss rush', items: [] }),
      publishedBy: ids.user,
      publishedAt: now,
    })
    .run();
  deps.db
    .update(schema.games)
    .set({ visibility: 'listed', publishedReleaseId: 'fork-release' })
    .where(eq(schema.games.id, game.id))
    .run();
  deps.db.update(schema.games).set({ publishedReleaseId: 'main-release-2' }).where(eq(schema.games.id, ids.game)).run();
}

it('returns the visible fork lineage and published feature notes without exposing private forks', async () => {
  const context = await world();
  const { deps, app } = context;
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'fork-maker',
      displayName: 'Sam',
      email: 'sam@example.test',
      platformRole: 'none',
      capability: 'creator',
    },
    {
      kind: 'user',
      userId: 'viewer',
      displayName: 'Lee',
      email: 'lee@example.test',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  deps.db.update(schema.games).set({ publishedReleaseId: releaseId }).where(eq(schema.games.id, ids.game)).run();
  const created = await fork(app, { name: 'Night Mode' }, 'fork-maker');
  expect(created.status).toBe(201);
  const { game, build } = (await created.json()) as { game: { id: string }; build: { id: string } };
  const request = async (user: string) => {
    const response = await app.request(`/api/v1/games/${ids.game}/forks`, { headers: asUser(user) });
    expect(response.status).toBe(200);
    return response.json();
  };
  expect((await request('viewer')).forks).toEqual([]);

  addReleases(deps, game, build);

  const player = await request('viewer');
  expect(player).toMatchObject({
    canManageForks: false,
    history: [
      expect.objectContaining({ id: 'main-release-2', version: '2.0.0', live: true }),
      expect.objectContaining({ id: releaseId, version: '1.0.0' }),
    ],
    forks: [
      expect.objectContaining({
        id: game.id,
        baseReleaseId: releaseId,
        baseVersion: '1.0.0',
        versionsAhead: 1,
        features: [{ text: 'Lantern pickups', version: '1.0.0' }],
      }),
    ],
    offers: [],
  });
  expect(player.history.find((release: { id: string }) => release.id === releaseId)).not.toHaveProperty('summary');
  const owner = await request(ids.user);
  expect(owner.canManageForks).toBe(true);
  expect(owner.history.find((release: { id: string }) => release.id === releaseId).summary).toBe('First release');
  deps.db.update(schema.games).set({ releaseState: 'coming_soon' }).where(eq(schema.games.id, game.id)).run();
  const restricted = await request('viewer');
  expect(restricted.forks[0]).toMatchObject({ canPlay: false, baseVersion: null, features: [] });
  deps.db.update(schema.games).set({ releaseState: 'released' }).where(eq(schema.games.id, game.id)).run();
  deps.db.update(schema.games).set({ releaseState: 'coming_soon' }).where(eq(schema.games.id, ids.game)).run();
  const restrictedParent = await request('viewer');
  expect(restrictedParent.history).toEqual([]);
  expect(restrictedParent.forks[0]).toMatchObject({
    canPlay: true,
    baseReleaseId: null,
    baseVersion: null,
    mergedIntoReleaseId: null,
  });
  deps.db.update(schema.games).set({ releaseState: 'released' }).where(eq(schema.games.id, ids.game)).run();
  recordReleaseCheck(deps, ids.build, 'failed');
  const failedParent = await request('viewer');
  expect(failedParent.history).toEqual([]);
  expect(failedParent.forks[0].baseVersion).toBeNull();
});

import { schema } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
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
      sha256: sha256Canonical({ entries: {}, entityOps: {} }),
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

async function historyForkFixture() {
  const { deps, app } = await world();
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
  const { game, build } = (await created.json()) as { game: { id: string }; build: { id: string } };
  addReleases(deps, game, build);
  for (const [id, gameId, summary] of [
    ['j_fork', game.id, 'Lanterns restore light when a player picks them up.'],
    ['j_other', ids.game, 'Another game’s private job'],
  ] as const) {
    deps.db
      .insert(schema.jobs)
      .values({
        id,
        gameId,
        branchId: 'main',
        creatorId: 'fork-maker',
        kind: 'feature',
        complexity: 1,
        state: 'done',
        start: 'now',
        slot: 'edit',
        plan: JSON.stringify({
          title: 'Feature',
          summary,
          scope: { included: [], excluded: [] },
          tickets: [{ key: 'feature', skills: [], dependsOn: [], acceptanceCriteria: [] }],
        }),
        reservation: '{}',
        hardCapMicroUsd: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
  deps.db
    .insert(schema.releaseChangelogBackfills)
    .values({
      releaseId: 'fork-release',
      changelogJson: JSON.stringify({
        summary: 'Night changes',
        items: [{ kind: 'add', text: 'Lantern pickups', jobId: 'j_fork' }],
      }),
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: 'fork-release-2',
      gameId: game.id,
      seq: 2,
      version: '1.1.0',
      buildId: build.id,
      snapshotId: 'fork-snapshot',
      gitTag: 'fork/v2',
      kind: 'publish',
      predecessorReleaseId: 'fork-release',
      changelogJson: JSON.stringify({
        summary: 'Music',
        items: [{ kind: 'add', text: 'Night music', jobId: 'j_other' }],
      }),
      publishedBy: 'fork-maker',
      publishedAt: now,
    })
    .run();
  deps.db.update(schema.games).set({ publishedReleaseId: 'fork-release-2' }).where(eq(schema.games.id, game.id)).run();
  const detail = async (userId: string) => {
    const response = await app.request(`/api/v1/games/${ids.game}/forks`, { headers: asUser(userId) });
    expect(response.status).toBe(200);
    return (await response.json()).forks[0];
  };

  return { deps, game, build, detail };
}

it('shows a fork owner the active release history without exposing it to other players', async () => {
  const { deps, game, build, detail } = await historyForkFixture();
  expect(await detail('fork-maker')).toMatchObject({
    versionsAhead: null,
    featuresComplete: false,
    featuresScope: 'latest',
    features: [{ text: 'Night music', version: '1.1.0' }],
    publisherView: {
      versionsAhead: 2,
      featuresComplete: false,
      featuresScope: 'history',
      features: [
        { text: 'Lantern pickups', version: '1.0.0' },
        { text: 'Night music', version: '1.1.0' },
      ],
    },
  });
  expect((await detail('fork-maker')).publisherView.features[0]).not.toHaveProperty('description');
  expect(await detail('viewer')).toMatchObject({
    versionsAhead: null,
    featuresComplete: false,
    features: [{ text: 'Night music', version: '1.1.0' }],
  });

  deps.db
    .insert(schema.releases)
    .values({
      id: 'fork-release-3',
      gameId: game.id,
      seq: 3,
      version: '1.1.1',
      buildId: build.id,
      snapshotId: 'fork-snapshot',
      gitTag: 'fork/v3',
      kind: 'rollback',
      predecessorReleaseId: 'fork-release-2',
      restoresReleaseId: 'fork-release',
      changelogJson: JSON.stringify({ summary: 'Rollback', items: [] }),
      publishedBy: 'fork-maker',
      publishedAt: now,
    })
    .run();
  deps.db.update(schema.games).set({ publishedReleaseId: 'fork-release-3' }).where(eq(schema.games.id, game.id)).run();
  expect(await detail('fork-maker')).toMatchObject({
    features: [],
    publisherView: {
      versionsAhead: 1,
      featuresComplete: false,
      featuresScope: 'history',
      features: [{ text: 'Lantern pickups', version: '1.0.0' }],
    },
  });
  deps.db
    .insert(schema.releases)
    .values({
      id: 'fork-release-4',
      gameId: game.id,
      seq: 4,
      version: '1.2.0',
      buildId: build.id,
      snapshotId: 'fork-snapshot',
      gitTag: 'fork/v4',
      kind: 'publish',
      predecessorReleaseId: 'missing-release',
      changelogJson: JSON.stringify({ summary: 'New', items: [{ kind: 'add', text: 'New feature' }] }),
      publishedBy: 'fork-maker',
      publishedAt: now,
    })
    .run();
  deps.db.update(schema.games).set({ publishedReleaseId: 'fork-release-4' }).where(eq(schema.games.id, game.id)).run();
  expect(await detail('fork-maker')).toMatchObject({
    versionsAhead: null,
    featuresComplete: false,
    features: [{ text: 'New feature', version: '1.2.0' }],
  });
});

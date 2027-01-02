import { schema } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import * as forkHistory from '../src/forks/fork-history.js';
import { recordReleaseCheck } from '../src/releases/release-check-store.js';
import { releaseId } from './forks-fixtures.js';
import { forker, viewer, offeredWorld, publishOfferedFork } from './forks-offer-fixtures.js';
import { asUser, installUsers, makeApp, type TestUser } from './helpers.js';
import { ids, now } from './release-fixtures.js';

async function forks(app: Awaited<ReturnType<typeof makeApp>>['app'], gameId: string, userId: string) {
  const response = await app.request(`/api/v1/games/${gameId}/forks`, { headers: asUser(userId) });
  expect(response.status).toBe(200);
  return (await response.json()) as {
    forkedFrom: { id: string; title: string } | null;
    forkReleaseId: string | null;
    forks: Array<{ id: string; title: string; published: boolean }>;
  };
}

const owner = asUser(ids.user);

it('only exposes offer-scoped public notes and leaves private offer estimates unavailable', async () => {
  const context = await offeredWorld();
  const first = (await (await context.offer({ fromRev: 1, toRev: 1, title: 'First' })).json()) as { id: string };
  let response = await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: owner });
  let body = await response.json();
  expect(body.offers[0]).toMatchObject({ id: first.id, baseVersion: '1.0.0', features: [], estimateSummary: null });
  context.gravity(2, 5);
  const { transactions } = await publishOfferedFork(context);
  const second = (await (await context.offer({ fromRev: 2, toRev: 2, title: 'Second' })).json()) as { id: string };
  response = await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: owner });
  body = await response.json();
  expect(body.offers.find((offer: { id: string }) => offer.id === first.id)).toMatchObject({
    features: [{ text: 'Change 1', version: '1.0.0' }],
    estimateSummary: 'Merge changes: Change 1',
  });
  expect(body.offers.find((offer: { id: string }) => offer.id === second.id)).toMatchObject({
    features: [{ text: 'Change 2', version: '1.0.0' }],
    estimateSummary: 'Merge changes: Change 2',
  });
  expect(await context.offersOf(viewer.userId)).toEqual([]);
  const lengthy = Array.from({ length: 9 }, (_, index) => ({
    kind: 'add',
    txId: transactions[0]!.id,
    text: `Change ${index} ${'x'.repeat(230)}`,
  }));
  context.deps.db
    .insert(schema.releaseChangelogBackfills)
    .values({ releaseId: 'offered-release', changelogJson: JSON.stringify({ summary: 'Changes', items: lengthy }) })
    .run();
  response = await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: owner });
  body = await response.json();
  expect(body.offers.find((offer: { id: string }) => offer.id === first.id).estimateSummary).toBeNull();
});

async function privateOfferHistoryWorld() {
  const context = await offeredWorld();
  context.gravity(2, 5);
  const { transactions } = await publishOfferedFork(context);
  context.deps.db
    .insert(schema.releaseChangelogBackfills)
    .values({
      releaseId: 'offered-release',
      changelogJson: JSON.stringify({
        summary: 'First',
        items: [{ kind: 'add', txId: transactions[0]!.id, text: 'Change 1 and an unoffered secret' }],
      }),
    })
    .run();
  const firstRelease = context.deps.db
    .select()
    .from(schema.releases)
    .where(eq(schema.releases.id, 'offered-release'))
    .get()!;
  const snapshot = context.deps.db
    .select()
    .from(schema.overrideSnapshots)
    .where(eq(schema.overrideSnapshots.id, 'offered-snapshot'))
    .get()!;
  context.deps.db
    .update(schema.overrideSnapshots)
    .set({ headRev: 1 })
    .where(eq(schema.overrideSnapshots.id, snapshot.id))
    .run();
  context.deps.db
    .insert(schema.overrideSnapshots)
    .values({ ...snapshot, id: 'offered-snapshot-2' })
    .run();
  context.deps.db
    .insert(schema.releases)
    .values({
      ...firstRelease,
      id: 'offered-release-2',
      seq: 2,
      version: '1.1.0',
      snapshotId: 'offered-snapshot-2',
      gitTag: 'fork/offered-2',
      predecessorReleaseId: 'offered-release',
      changelogJson: JSON.stringify({
        summary: 'Second',
        items: [{ kind: 'add', txId: transactions[1]!.id, text: 'Change 2' }],
      }),
    })
    .run();
  context.deps.db
    .update(schema.games)
    .set({
      visibility: 'private',
      publishedReleaseId: 'offered-release-2',
    })
    .where(eq(schema.games.id, context.forkId))
    .run();
  return context;
}

it('shares only the offered revisions from a private fork across its active releases', async () => {
  const context = await privateOfferHistoryWorld();
  const first = (await (await context.offer({ fromRev: 1, toRev: 1, title: 'First' })).json()) as { id: string };
  const second = (await (await context.offer({ fromRev: 2, toRev: 2, title: 'Second' })).json()) as { id: string };
  const history = vi.spyOn(forkHistory, 'activeForkReleases');
  const response = await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: owner });
  expect(history).toHaveBeenCalledTimes(1);
  history.mockRestore();
  const body = await response.json();
  expect(body.offers.find((offer: { id: string }) => offer.id === first.id)).toMatchObject({
    features: [{ text: 'Gravity 4', version: '1.0.0' }],
    estimateSummary: 'Merge changes: Gravity 4',
  });
  expect(body.offers.find((offer: { id: string }) => offer.id === second.id)).toMatchObject({
    features: [{ text: 'Gravity 5', version: '1.1.0' }],
    estimateSummary: 'Merge changes: Gravity 5',
  });
  expect(JSON.stringify(body.offers)).not.toContain('unoffered secret');
  context.deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, context.forkId)).run();
  const listed = await (await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: owner })).json();
  expect(listed.offers.find((offer: { id: string }) => offer.id === first.id)).toMatchObject({
    features: [],
    estimateSummary: null,
  });
  expect(JSON.stringify(listed.offers)).not.toContain('unoffered secret');
  context.deps.db.update(schema.games).set({ visibility: 'private' }).where(eq(schema.games.id, context.forkId)).run();
  const player = await (
    await context.app.request(`/api/v1/games/${ids.game}/forks`, {
      headers: asUser(viewer.userId),
    })
  ).json();
  expect(player.offers).toEqual([]);
  expect(player.forks).toEqual([]);

  context.deps.db.update(schema.games).set({ ownerId: viewer.userId }).where(eq(schema.games.id, context.forkId)).run();
  const transferred = await (await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: owner })).json();
  expect(transferred.offers.find((offer: { id: string }) => offer.id === first.id)).toMatchObject({
    features: [],
    estimateSummary: null,
  });
  context.deps.db.update(schema.games).set({ ownerId: forker.userId }).where(eq(schema.games.id, context.forkId)).run();
  context.deps.db
    .insert(schema.user)
    .values({
      id: ids.user,
      email: 'creator@example.test',
      name: 'Creator',
      emailVerified: true,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    })
    .run();
  context.deps.db
    .insert(schema.gameAccess)
    .values({
      gameId: context.forkId,
      email: 'creator@example.test',
      access: 'hide',
      updatedBy: forker.userId,
      updatedAt: now,
    })
    .run();
  const hidden = await (await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: owner })).json();
  expect(hidden.offers.find((offer: { id: string }) => offer.id === first.id)).toMatchObject({
    features: [],
    estimateSummary: null,
  });
});

it('does not estimate a private offer from build bookkeeping or redacted labels', async () => {
  const context = await offeredWorld();
  context.gravity(2, 5, 'system', 'Switched to build 2');
  context.gravity(3, 6, 'manual', 'Email sam@example.test');
  await publishOfferedFork(context);
  context.deps.db.update(schema.games).set({ visibility: 'private' }).where(eq(schema.games.id, context.forkId)).run();
  const { id } = (await (await context.offer({ fromRev: 1, toRev: 3 })).json()) as { id: string };
  const body = await (await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: owner })).json();
  expect(body.offers.find((offer: { id: string }) => offer.id === id)).toMatchObject({
    features: [{ text: 'Gravity 4', version: '1.0.0' }],
    estimateSummary: null,
  });
  expect(JSON.stringify(body.offers)).not.toContain('sam@example.test');
  expect(JSON.stringify(body.offers)).not.toContain('Switched to build');
});

it('requires edit authority for offer controls, even when the player or QA owns the game', async () => {
  const context = await offeredWorld();
  const created = await context.offer();
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  for (const email of ['creator@example.test', forker.email]) {
    context.deps.db.insert(schema.allowedUsers).values({ email, role: 'player', addedBy: 'test', addedAt: now }).run();
  }
  const parent = await (await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: owner })).json();
  expect(parent).toMatchObject({ canManageForks: false, offers: [] });
  expect((await context.decide(id, 'take')).status).toBe(403);
  expect((await context.decide(id, 'decline')).status).toBe(403);
  const copy = await (
    await context.app.request(`/api/v1/games/${context.forkId}/forks`, { headers: asUser(forker.userId) })
  ).json();
  expect(copy.canOffer).toBe(false);
  expect((await context.offer()).status).toBe(403);

  const qa: TestUser = {
    kind: 'user',
    userId: 'qa-owner',
    displayName: 'QA',
    email: 'qa@example.test',
    platformRole: 'qa',
    capability: 'creator',
  };
  installUsers(context.deps, [qa]);
  context.deps.db.update(schema.games).set({ ownerId: qa.userId }).where(eq(schema.games.id, ids.game)).run();
  const qaView = await (
    await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: asUser(qa.userId) })
  ).json();
  expect(qaView).toMatchObject({ canManageForks: false, offers: [] });
  expect((await context.decide(id, 'take', asUser(qa.userId))).status).toBe(403);
});

async function landedOfferFixture(context: Awaited<ReturnType<typeof offeredWorld>>) {
  const { deps, forkId } = context;
  const { branch } = await publishOfferedFork(context);
  deps.db
    .insert(schema.branches)
    .values({
      id: 'review-version',
      gameId: ids.game,
      name: 'Review version',
      gitRef: 'review',
      forkParentBranchId: ids.main,
      forkParentRev: 0,
      headRev: 1,
      latestBuildId: ids.build,
      status: 'active',
      createdBy: ids.user,
      createdAt: now,
    })
    .run();
  for (const [id, branchId] of [
    ['offered-tx', 'review-version'],
    ['main-tx', ids.main],
  ] as const) {
    deps.db
      .insert(schema.designTransactions)
      .values({
        id,
        gameId: ids.game,
        branchId,
        rev: 1,
        baseRev: 0,
        leaseToken: 0,
        actor: ids.user,
        kind: 'merge',
        label: 'Merged changes',
        baseBuildId: ids.build,
        commandsJson: '[]',
        patchesJson: '[]',
        inverseJson: '[]',
        createdAt: now,
      })
      .run();
  }
  deps.db
    .insert(schema.mergePlans)
    .values([
      {
        id: 'offer-plan',
        gameId: ids.game,
        sourceBranchId: branch.id,
        targetBranchId: 'review-version',
        baseRev: 0,
        targetHeadRev: 0,
        planJson: JSON.stringify({ conflicts: [], auto: [] }),
        status: 'landed',
        landedTxId: 'offered-tx',
        createdAt: now,
      },
      {
        id: 'main-plan',
        gameId: ids.game,
        sourceBranchId: 'review-version',
        targetBranchId: ids.main,
        baseRev: 0,
        targetHeadRev: 0,
        planJson: JSON.stringify({ sourceHeadRev: 0, conflicts: [], auto: [] }),
        status: 'landed',
        landedTxId: 'main-tx',
        createdAt: now,
      },
    ])
    .run();
  deps.db.update(schema.branches).set({ headRev: 1 }).where(eq(schema.branches.id, ids.main)).run();
  deps.db
    .insert(schema.forkOffers)
    .values({
      id: 'taken-offer',
      sourceGameId: forkId,
      sourceBranchId: branch.id,
      fromRev: 1,
      toRev: 1,
      targetGameId: ids.game,
      title: 'Change',
      offeredBy: forker.userId,
      status: 'taken',
      targetBranchId: 'review-version',
      mergePlanId: 'offer-plan',
      createdAt: now,
    })
    .run();
  return branch;
}

function publishMergedMain(context: Awaited<ReturnType<typeof offeredWorld>>) {
  context.deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: 'main-merged-snapshot',
      gameId: ids.game,
      branchId: ids.main,
      buildId: ids.build,
      headRev: 1,
      sha256: sha256Canonical({ entries: {}, entityOps: {} }),
      entriesJson: '[]',
      entityOpsJson: '[]',
      foldSha: 'a'.repeat(40),
      createdAt: now,
    })
    .run();
  context.deps.db
    .insert(schema.releases)
    .values({
      id: 'main-merged-release',
      gameId: ids.game,
      seq: 3,
      version: '3.0.0',
      buildId: ids.build,
      snapshotId: 'main-merged-snapshot',
      gitTag: 'main/merged',
      kind: 'publish',
      changelogJson: JSON.stringify({ summary: 'Merged', items: [] }),
      publishedBy: ids.user,
      publishedAt: now,
    })
    .run();
  context.deps.db
    .update(schema.games)
    .set({ publishedReleaseId: 'main-merged-release' })
    .where(eq(schema.games.id, ids.game))
    .run();
}

it('marks a fork merged only when the main plan captured its complete offered revision', async () => {
  const context = await offeredWorld();
  const branch = await landedOfferFixture(context);
  const status = async () =>
    (await forks(context.app, ids.game, ids.user)).forks[0] as unknown as {
      status: string;
      mergedIntoReleaseId: string | null;
    };
  expect(await status()).toMatchObject({ status: 'open', mergedIntoReleaseId: null });
  context.deps.db
    .update(schema.mergePlans)
    .set({ planJson: JSON.stringify({ sourceHeadRev: 1, conflicts: [], auto: [] }) })
    .where(eq(schema.mergePlans.id, 'main-plan'))
    .run();
  expect(await status()).toMatchObject({ status: 'merged', mergedIntoReleaseId: null });
  expect((await forks(context.app, ids.game, viewer.userId)).forks[0]).toMatchObject({
    status: 'open',
    mergedIntoReleaseId: null,
  });
  context.deps.db
    .update(schema.mergePlans)
    .set({ planJson: JSON.stringify({ conflicts: [{ resolution: 'theirs' }], auto: [] }) })
    .where(eq(schema.mergePlans.id, 'offer-plan'))
    .run();
  expect(await status()).toMatchObject({ status: 'open', mergedIntoReleaseId: null });
  context.deps.db
    .update(schema.mergePlans)
    .set({ planJson: JSON.stringify({ conflicts: [], auto: [] }) })
    .where(eq(schema.mergePlans.id, 'offer-plan'))
    .run();
  context.deps.db
    .update(schema.overrideSnapshots)
    .set({ headRev: 2 })
    .where(eq(schema.overrideSnapshots.id, 'offered-snapshot'))
    .run();
  expect(await status()).toMatchObject({ status: 'open', mergedIntoReleaseId: null });
  context.deps.db
    .update(schema.overrideSnapshots)
    .set({ headRev: 1 })
    .where(eq(schema.overrideSnapshots.id, 'offered-snapshot'))
    .run();
  publishMergedMain(context);
  expect(await status()).toMatchObject({ status: 'merged', mergedIntoReleaseId: 'main-merged-release' });
  expect((await forks(context.app, ids.game, viewer.userId)).forks[0]).toMatchObject({
    status: 'merged',
    mergedIntoReleaseId: 'main-merged-release',
  });
  context.deps.db
    .update(schema.games)
    .set({ publishedReleaseId: releaseId })
    .where(eq(schema.games.id, ids.game))
    .run();
  expect(await status()).toMatchObject({ status: 'open', mergedIntoReleaseId: null });
  context.deps.db
    .update(schema.games)
    .set({ publishedReleaseId: 'main-merged-release' })
    .where(eq(schema.games.id, ids.game))
    .run();
  context.deps.db
    .insert(schema.forkOffers)
    .values({
      id: 'new-offer',
      sourceGameId: context.forkId,
      sourceBranchId: branch.id,
      fromRev: 1,
      toRev: 1,
      targetGameId: ids.game,
      title: 'New',
      offeredBy: forker.userId,
      status: 'offered',
      createdAt: now,
    })
    .run();
  expect(await status()).toMatchObject({ status: 'offered', mergedIntoReleaseId: null });
});

it('does not show a rolled-back unpublished merge or a failed fork release as merged', async () => {
  const context = await offeredWorld();
  await landedOfferFixture(context);
  context.deps.db
    .update(schema.mergePlans)
    .set({ planJson: JSON.stringify({ sourceHeadRev: 1, conflicts: [], auto: [] }) })
    .where(eq(schema.mergePlans.id, 'main-plan'))
    .run();
  expect((await forks(context.app, ids.game, ids.user)).forks[0]).toMatchObject({ status: 'merged' });
  context.deps.db
    .insert(schema.releases)
    .values({
      id: 'rollback-before-merge',
      gameId: ids.game,
      seq: 2,
      version: '2.0.0',
      buildId: ids.build,
      snapshotId: 'snap_source',
      gitTag: 'main/rollback',
      kind: 'rollback',
      restoresReleaseId: releaseId,
      changelogJson: JSON.stringify({ summary: 'Rollback', items: [] }),
      publishedBy: ids.user,
      publishedAt: now,
    })
    .run();
  context.deps.db
    .update(schema.games)
    .set({ publishedReleaseId: 'rollback-before-merge' })
    .where(eq(schema.games.id, ids.game))
    .run();
  expect((await forks(context.app, ids.game, ids.user)).forks[0]).toMatchObject({ status: 'open' });
  context.deps.db
    .update(schema.games)
    .set({ publishedReleaseId: releaseId })
    .where(eq(schema.games.id, ids.game))
    .run();
  publishMergedMain(context);
  expect((await forks(context.app, ids.game, viewer.userId)).forks[0]).toMatchObject({ status: 'merged' });
  const forkBuild = context.deps.db.select().from(schema.builds).where(eq(schema.builds.gameId, context.forkId)).get()!;
  recordReleaseCheck(context.deps, forkBuild.id, 'failed');
  expect((await forks(context.app, ids.game, ids.user)).forks[0]).toMatchObject({ status: 'open' });
  expect((await forks(context.app, ids.game, viewer.userId)).forks[0]).toMatchObject({ status: 'open' });
});

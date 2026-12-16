import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { recordReleaseCheck } from '../src/releases/release-check-store.js';
import { fork, releaseId, world } from './forks-fixtures.js';
import { asUser, installUsers, makeApp, type TestUser } from './helpers.js';
import { ids, now } from './release-fixtures.js';

const makers: TestUser[] = ['a', 'b'].map((key) => ({
  kind: 'user',
  userId: `u_maker_${key}`,
  displayName: `Maker ${key}`,
  email: `maker-${key}@example.test`,
  platformRole: 'none',
  capability: 'creator',
}));
const [forker, viewer] = makers as [TestUser, TestUser];

async function forks(app: Awaited<ReturnType<typeof makeApp>>['app'], gameId: string, userId: string) {
  const response = await app.request(`/api/v1/games/${gameId}/forks`, { headers: asUser(userId) });
  expect(response.status).toBe(200);
  return (await response.json()) as {
    forkedFrom: { id: string; title: string } | null;
    forkReleaseId: string | null;
    forks: Array<{ id: string; title: string; published: boolean }>;
  };
}

async function forkedWorld() {
  const context = await world();
  installUsers(context.deps, makers);
  context.deps.db
    .update(schema.games)
    .set({ publishedReleaseId: releaseId })
    .where(eq(schema.games.id, ids.game))
    .run();
  const response = await fork(context.app, { visibility: 'private', name: 'Spooky night' }, forker.userId);
  expect(response.status).toBe(201);
  const forkId = ((await response.json()) as { game: { id: string } }).game.id;
  return { ...context, forkId };
}

const owner = asUser(ids.user);
const json = { 'content-type': 'application/json' };

async function offeredWorld() {
  const context = await forkedWorld();
  const { deps } = context;
  // The original has no checkout here, so a new version needs no git fork point.
  deps.db.update(schema.games).set({ githubPath: null }).where(eq(schema.games.id, ids.game)).run();
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build, ids.main);
  await writeFile(join(context.artifactPath, 'manifest.json'), JSON.stringify(manifest()));
  const copyMain = resolveBranch(deps.sqlite, context.forkId, 'main');
  const gravity = (rev: number, value: number, gameId = context.forkId, branchId = copyMain.id) =>
    appendTransaction(deps.sqlite, {
      gameId,
      branchId,
      baseRev: rev - 1,
      leaseToken: 0,
      actor: ids.user,
      kind: 'system',
      label: `Gravity ${value}`,
      baseBuildId: resolveBranch(deps.sqlite, gameId, branchId).latestBuildId!,
      commands: [],
      patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value }],
      inverse: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 9.8 }],
    });
  gravity(1, 4);
  const offer = (body: object = { title: 'Lighter gravity' }, userId = forker.userId) =>
    context.app.request(`/api/v1/games/${context.forkId}/offers`, {
      method: 'POST',
      headers: { ...asUser(userId), ...json },
      body: JSON.stringify(body),
    });
  const decide = (offerId: string, verb: 'take' | 'decline', headers = owner) =>
    context.app.request(`/api/v1/games/${ids.game}/offers/${offerId}/${verb}`, { method: 'POST', headers });
  const offersOf = async (userId: string) => {
    const response = await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: asUser(userId) });
    return ((await response.json()) as { offers: Array<{ id: string; title: string }> }).offers;
  };
  return { ...context, gravity, offer, decide, offersOf };
}

function manifest() {
  return {
    id: 'fixture',
    sdk: '^1.0.0',
    title: 'Fixture',
    inputs: { actions: {} },
    presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
    view: 'topdown',
    dimension: '2d',
    capabilities: [],
    palette: { categories: [], items: [] },
    tools: [],
    gizmos: {},
    saves: false,
    controls: [],
    overrides: { aliases: {}, retired: [] },
  };
}

async function publishOfferedFork(context: Awaited<ReturnType<typeof offeredWorld>>) {
  const { deps, forkId } = context;
  const branch = resolveBranch(deps.sqlite, forkId, 'main');
  const build = deps.db.select().from(schema.builds).where(eq(schema.builds.gameId, forkId)).get()!;
  const transactions = deps.db
    .select()
    .from(schema.designTransactions)
    .where(eq(schema.designTransactions.branchId, branch.id))
    .orderBy(schema.designTransactions.rev)
    .all();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: 'offered-snapshot',
      gameId: forkId,
      branchId: branch.id,
      buildId: build.id,
      headRev: branch.headRev,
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
      id: 'offered-release',
      gameId: forkId,
      seq: 1,
      version: '1.0.0',
      buildId: build.id,
      snapshotId: 'offered-snapshot',
      gitTag: 'fork/offered',
      kind: 'publish',
      changelogJson: JSON.stringify({
        summary: 'Changes',
        items: transactions.map((transaction) => ({
          kind: 'add',
          txId: transaction.id,
          text: `Change ${transaction.rev}`,
        })),
      }),
      publishedBy: forker.userId,
      publishedAt: now,
    })
    .run();
  deps.db
    .update(schema.games)
    .set({ visibility: 'listed', publishedReleaseId: 'offered-release' })
    .where(eq(schema.games.id, forkId))
    .run();
  return { branch, transactions };
}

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
      sha256: 'e'.repeat(64),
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

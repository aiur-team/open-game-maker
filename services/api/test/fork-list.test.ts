import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { fork, releaseId, world } from './forks-fixtures.js';
import { asUser, installUsers, makeApp, type TestUser } from './helpers.js';
import { ids } from './release-fixtures.js';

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

it('shows a copy to its maker at once and to everyone else only once it is published', async () => {
  const context = await forkedWorld();

  expect((await forks(context.app, ids.game, forker.userId)).forks).toEqual([
    expect.objectContaining({ id: context.forkId, title: 'Spooky night', published: false }),
  ]);
  expect((await forks(context.app, ids.game, viewer.userId)).forks).toEqual([]);

  // Published but private: nobody else can play it, so it stays hidden.
  context.deps.db
    .update(schema.games)
    .set({ publishedReleaseId: 'rel_fork' })
    .where(eq(schema.games.id, context.forkId))
    .run();
  expect((await forks(context.app, ids.game, viewer.userId)).forks).toEqual([]);

  // Listed but never published stays hidden too: a fork is visible once it is published.
  context.deps.db
    .update(schema.games)
    .set({ publishedReleaseId: null })
    .where(eq(schema.games.id, context.forkId))
    .run();
  context.deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, context.forkId)).run();
  expect((await forks(context.app, ids.game, viewer.userId)).forks).toEqual([]);

  context.deps.db
    .update(schema.games)
    .set({ publishedReleaseId: 'rel_fork' })
    .where(eq(schema.games.id, context.forkId))
    .run();
  expect((await forks(context.app, ids.game, viewer.userId)).forks).toEqual([
    expect.objectContaining({ id: context.forkId, published: true }),
  ]);
});

it('names the original from the copy', async () => {
  const context = await forkedWorld();
  expect(await forks(context.app, context.forkId, forker.userId)).toMatchObject({
    forkedFrom: { id: ids.game, title: 'Spooky Castle' },
    forks: [],
  });
});

it('exposes only the forks route and response field', async () => {
  const context = await forkedWorld();
  const headers = asUser(forker.userId);
  const response = await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ forks: [expect.objectContaining({ id: context.forkId })] });
  expect(body).not.toHaveProperty('variants');
  expect((await context.app.request(`/api/v1/games/${ids.game}/variants`, { headers })).status).toBe(404);
});

it('offers the published release to copy only while the original allows copies', async () => {
  const context = await forkedWorld();
  expect((await forks(context.app, ids.game, viewer.userId)).forkReleaseId).toBe(releaseId);

  context.deps.db.update(schema.games).set({ forkable: false }).where(eq(schema.games.id, ids.game)).run();
  expect((await forks(context.app, ids.game, viewer.userId)).forkReleaseId).toBeNull();
});

it('offers no copy of a release whose build is gone', async () => {
  const context = await forkedWorld();
  context.deps.db.update(schema.builds).set({ artifact: 'gc' }).where(eq(schema.builds.id, ids.build)).run();
  expect((await forks(context.app, ids.game, viewer.userId)).forkReleaseId).toBeNull();
});

// core#2340: the copy's maker offers a change back; the original's owner takes it into a new version or declines.
const owner = asUser(ids.user);
const json = { 'content-type': 'application/json' };

it('identifies a game without a fork source when it tries to offer a change', async () => {
  const context = await forkedWorld();
  const response = await context.app.request(`/api/v1/games/${ids.game}/offers`, {
    method: 'POST',
    headers: { ...owner, ...json },
    body: '{}',
  });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'not_a_fork' });
});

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

it("shows a maker's offer on the original's Forks, and taking it plans it into a new version", async () => {
  const context = await offeredWorld();
  expect((await forks(context.app, context.forkId, forker.userId)) as object).toMatchObject({
    canOffer: true,
  });
  expect((await forks(context.app, ids.game, forker.userId)) as object).toMatchObject({ canOffer: false });
  // Only the copy's maker offers from it; the original's owner cannot even see this private copy.
  expect((await context.offer({ title: 'Lighter gravity' }, ids.user)).status).toBe(404);

  const created = await context.offer();
  expect(created.status).toBe(201);
  const offer = (await created.json()) as { id: string };
  expect(offer).toMatchObject({
    title: 'Lighter gravity',
    from: { id: context.forkId, title: 'Spooky night' },
    status: 'offered',
  });
  // Offering the same change again returns the same offer.
  expect(await (await context.offer()).json()).toMatchObject({ id: offer.id });
  expect(await context.offersOf(ids.user)).toEqual([expect.objectContaining({ id: offer.id })]);
  expect(await context.offersOf(forker.userId)).toEqual([]);
  expect(await context.offersOf(viewer.userId)).toEqual([]);

  expect((await context.decide(offer.id, 'take', asUser(forker.userId))).status).toBe(403);
  const taken = await context.decide(offer.id, 'take');
  expect(taken.status).toBe(201);
  const { plan } = (await taken.json()) as {
    plan: { id: string; targetBranchId: string; sourceGameId: string; status: string; auto: unknown[] };
  };
  expect(plan).toMatchObject({
    sourceGameId: context.forkId,
    status: 'resolving',
    auto: [],
    conflicts: [{ path: '/globals/world.gravity', ours: { after: 4 }, theirs: { after: 9.8 } }],
  });
  const version = resolveBranch(context.deps.sqlite, ids.game, plan.targetBranchId);
  expect(version).toMatchObject({ name: 'Lighter gravity', status: 'active' });
  expect(resolveBranch(context.deps.sqlite, ids.game, 'main').headRev).toBe(0);

  // The merge screen's routes read the plan and preview it against the new version, never main.
  const path = `/api/v1/games/${ids.game}/branches/${version.id}/merges/${plan.id}`;
  expect((await context.app.request(path, { headers: owner })).status).toBe(200);
  const resolved = await context.app.request(`${path}/resolve-all`, {
    method: 'POST',
    headers: { ...owner, ...json },
    body: JSON.stringify({ resolution: 'ours' }),
  });
  expect(resolved.status).toBe(200);
  const previewed = await context.app.request(`${path}/preview`, { method: 'POST', headers: owner });
  expect(previewed.status).toBe(200);
  expect(await previewed.json()).toMatchObject({ doc: { globals: { 'world.gravity': 4 } } });
  const lease = await context.app.request(`/api/v1/games/${ids.game}/branches/${version.id}/lease`, {
    method: 'POST',
    headers: { ...owner, ...json },
    body: JSON.stringify({ sessionId: 'merge-screen' }),
  });
  const { token } = (await lease.json()) as { token: number };
  const landed = await context.app.request(`${path}/land`, {
    method: 'POST',
    headers: { ...owner, ...json },
    body: JSON.stringify({ sessionId: 'merge-screen', token }),
  });
  expect(landed.status).toBe(200);
  expect(resolveBranch(context.deps.sqlite, ids.game, version.id).headRev).toBe(1);
  expect(resolveBranch(context.deps.sqlite, ids.game, 'main').headRev).toBe(0);

  expect(await context.offersOf(ids.user)).toEqual([]);
  expect((await context.decide(offer.id, 'take')).status).toBe(409);
});

it('raises a conflict card where the original changed the same thing since the copy', async () => {
  const context = await offeredWorld();
  context.gravity(1, 12, ids.game, ids.main);
  const offer = (await (await context.offer()).json()) as { id: string };
  const taken = await context.decide(offer.id, 'take');
  expect(taken.status).toBe(201);
  expect(await taken.json()).toMatchObject({
    plan: {
      status: 'resolving',
      auto: [],
      conflicts: [
        {
          kind: 'both_changed',
          path: '/globals/world.gravity',
          ours: { after: 4 },
          theirs: { after: 12 },
        },
      ],
    },
  });
});

it('declines an offer, which then leaves the list and cannot be taken', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  const declined = await context.decide(offer.id, 'decline');
  expect(declined.status).toBe(200);
  expect(await declined.json()).toMatchObject({ status: 'declined' });
  expect(await context.offersOf(ids.user)).toEqual([]);
  expect((await context.decide(offer.id, 'take')).status).toBe(409);
  expect(context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all()).toHaveLength(
    1,
  );
});

it("refuses an offer whose assets the original's audience may not have, when offered and when taken", async () => {
  const context = await offeredWorld();
  const reason = { code: 'rights' as const, path: 'assets/door.fbx', detail: 'Synty redistribution: none' };
  let refuse = true;
  context.runtime.checkRights = vi.fn(async (_path, visibility) => (refuse && visibility === 'public' ? [reason] : []));

  const refused = await context.offer();
  expect(refused.status).toBe(422);
  expect(await refused.json()).toEqual({ rights: [reason] });
  expect(context.deps.db.select().from(schema.forkOffers).all()).toEqual([]);

  refuse = false;
  const offer = (await (await context.offer()).json()) as { id: string };
  refuse = true;
  const notTaken = await context.decide(offer.id, 'take');
  expect(notTaken.status).toBe(422);
  expect(await notTaken.json()).toEqual({ rights: [reason] });
  expect(context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all()).toHaveLength(
    1,
  );
  expect(await context.offersOf(ids.user)).toEqual([expect.objectContaining({ id: offer.id })]);
});

it('refuses an offer with no change in it', async () => {
  const context = await offeredWorld();
  expect((await context.offer({ fromRev: 2 })).status).toBe(422);
  expect((await context.offer({ fromRev: 1, toRev: 5 })).status).toBe(422);
});

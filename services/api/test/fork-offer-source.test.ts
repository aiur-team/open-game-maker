import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Patch } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { appendBuildSwitch, appendTransaction, resolveBranch } from '../src/design/store.js';
import { buildReferences } from '../src/releases/gc.js';
import { forker, manifest, offeredWorld } from './forks-offer-fixtures.js';
import { ids } from './release-fixtures.js';

it('checks and plans the offered build even if the fork receives a later build', async () => {
  const context = await offeredWorld();
  const sourceBranch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  const offeredBuild = context.deps.db
    .select()
    .from(schema.builds)
    .where(eq(schema.builds.id, sourceBranch.latestBuildId!))
    .get()!;
  const offer = (await (await context.offer()).json()) as { id: string };
  expect(
    context.deps.db.select().from(schema.forkOffers).where(eq(schema.forkOffers.id, offer.id)).get(),
  ).toMatchObject({
    sourceBuildId: offeredBuild.id,
    sourceGitSha: offeredBuild.gitSha,
    sourceBaseBuildId: offeredBuild.id,
    sourceBaseGitSha: offeredBuild.gitSha,
  });
  const newerBuild = { ...offeredBuild, id: ids.build2, gitSha: 'e'.repeat(40), artifactPath: '/later-build' };
  context.deps.db.insert(schema.builds).values(newerBuild).run();
  appendBuildSwitch(
    context.deps.sqlite,
    {
      gameId: context.forkId,
      branchId: sourceBranch.id,
      baseRev: sourceBranch.headRev,
      leaseToken: 0,
      actor: forker.userId,
      kind: 'system',
      label: 'Switched to a later build',
      baseBuildId: newerBuild.id,
      commands: [{ op: 'invoke', command: 'build.switch', args: { from: offeredBuild.id, to: newerBuild.id } }],
      patches: [],
      inverse: [],
    },
    newerBuild.id,
  );
  expect(buildReferences(context.deps, offeredBuild.id)).toContain('fork offer');
  const reason = { code: 'rights' as const, path: 'assets/later.fbx', detail: 'Not offered' };
  context.runtime.checkRights = vi.fn(async (path) => (path === newerBuild.artifactPath ? [reason] : []));

  const taken = await context.decide(offer.id, 'take');
  expect(taken.status).toBe(201);
  expect(context.runtime.checkRights).toHaveBeenCalledWith(offeredBuild.artifactPath, 'public', 'games/spooky-night');
  expect(await taken.json()).toMatchObject({ plan: { sourceHeadRev: 1, sourceBuildId: offeredBuild.id } });
});

it('refuses an offer that crosses a build change before it is sent, because it could not be taken', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  const before = context.deps.db.select().from(schema.builds).where(eq(schema.builds.id, branch.latestBuildId!)).get()!;
  const artifactPath = join(context.deps.config.gamesRoot, context.forkId, ids.build2);
  await mkdir(join(artifactPath, 'design'), { recursive: true });
  await writeFile(join(artifactPath, 'design', 'design.json'), JSON.stringify(context.doc));
  await writeFile(join(artifactPath, 'manifest.json'), JSON.stringify(manifest()));
  const after = { ...before, id: ids.build2, gitSha: 'e'.repeat(40), artifactPath };
  context.deps.db.insert(schema.builds).values(after).run();
  appendBuildSwitch(
    context.deps.sqlite,
    {
      gameId: context.forkId,
      branchId: branch.id,
      baseRev: branch.headRev,
      leaseToken: 0,
      actor: forker.userId,
      kind: 'system',
      label: 'Switched to a later build',
      baseBuildId: after.id,
      commands: [{ op: 'invoke', command: 'build.switch', args: { from: before.id, to: after.id } }],
      patches: [],
      inverse: [],
    },
    after.id,
  );
  const response = await context.offer({ fromRev: 2, toRev: 2 });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_merge_unavailable' });
  expect(context.deps.db.select().from(schema.forkOffers).all()).toEqual([]);
});

it('refuses to take an offer when the original no longer has what it changes', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  const entityId = 'e_01ARZ3NDEKTSV4RRFFQ69G5FAV';
  const door = { id: entityId, prefab: 'door', level: 'level_1', origin: 'creator', props: { x: 1 } };
  const write = (gameId: string, branchId: string, baseRev: number, patches: Patch[]) =>
    appendTransaction(context.deps.sqlite, {
      ...{ gameId, branchId, baseRev, leaseToken: 0, actor: forker.userId, kind: 'system', label: 'Door' },
      baseBuildId: gameId === ids.game ? ids.build : branch.latestBuildId!,
      ...{ commands: [], patches, inverse: [] },
    });
  const add: Patch = { op: 'add', path: ['entities', entityId], value: door };
  write(context.forkId, branch.id, 1, [add]);
  write(context.forkId, branch.id, 2, [{ op: 'replace', path: ['entities', entityId, 'props', 'x'], value: 2 }]);
  write(ids.game, ids.main, 0, [add]);
  const response = await context.offer({ fromRev: 3, toRev: 3 });
  expect(response.status).toBe(201);
  const offer = (await response.json()) as { id: string };
  write(ids.game, ids.main, 1, [{ op: 'remove', path: ['entities', entityId] }]);

  const taken = await context.decide(offer.id, 'take');
  expect(taken.status).toBe(409);
  expect(await taken.json()).toEqual({ error: 'offer_merge_unavailable' });
});

it.each(['building', 'failed'] as const)('refuses to pin a %s source build', async (status) => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  context.deps.db.update(schema.builds).set({ status }).where(eq(schema.builds.id, branch.latestBuildId!)).run();
  const response = await context.offer();
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_build_missing' });
});

it('rejects an offer whose historical base build was already collected', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  const before = context.deps.db.select().from(schema.builds).where(eq(schema.builds.id, branch.latestBuildId!)).get()!;
  const after = { ...before, id: ids.build2, gitSha: 'e'.repeat(40) };
  context.deps.db.insert(schema.builds).values(after).run();
  appendBuildSwitch(
    context.deps.sqlite,
    {
      gameId: context.forkId,
      branchId: branch.id,
      baseRev: branch.headRev,
      leaseToken: 0,
      actor: forker.userId,
      kind: 'system',
      label: 'New build',
      baseBuildId: after.id,
      commands: [{ op: 'invoke', command: 'build.switch', args: { from: before.id, to: after.id } }],
      patches: [],
      inverse: [],
    },
    after.id,
  );
  context.deps.db.update(schema.builds).set({ artifact: 'gc' }).where(eq(schema.builds.id, before.id)).run();
  const response = await context.offer({ fromRev: 2, toRev: 2 });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_build_missing' });
});

it('does not create an offer if the fork changes while its rights are checked', async () => {
  const context = await offeredWorld();
  let started!: () => void;
  let finish!: () => void;
  const checking = new Promise<void>((resolve) => (started = resolve));
  const gate = new Promise<void>((resolve) => (finish = resolve));
  context.runtime.checkRights = vi.fn(async () => {
    started();
    await gate;
    return [];
  });
  const pending = context.offer();
  await checking;
  context.gravity(2, 3);
  finish();
  const response = await pending;
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_source_changed' });
  expect(context.deps.db.select().from(schema.forkOffers).all()).toEqual([]);
});

it('does not pin a build collected during the rights check', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  let started!: () => void;
  let finish!: () => void;
  const checking = new Promise<void>((resolve) => (started = resolve));
  const gate = new Promise<void>((resolve) => (finish = resolve));
  context.runtime.checkRights = vi.fn(async () => {
    started();
    await gate;
    return [];
  });
  const pending = context.offer();
  await checking;
  context.deps.db
    .update(schema.builds)
    .set({ artifact: 'gc' })
    .where(eq(schema.builds.id, branch.latestBuildId!))
    .run();
  finish();
  const response = await pending;
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_build_missing' });
  expect(context.deps.db.select().from(schema.forkOffers).all()).toEqual([]);
});

it('refuses an offer if its pinned build no longer has the captured source revision', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  const sourceBranch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  context.deps.db
    .update(schema.builds)
    .set({ gitSha: 'e'.repeat(40) })
    .where(eq(schema.builds.id, sourceBranch.latestBuildId!))
    .run();
  const response = await context.decide(offer.id, 'take');
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_build_missing' });
  expect(context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all()).toHaveLength(
    1,
  );
});

it('refuses a pinned build that failed after the offer was made', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  context.deps.db
    .update(schema.builds)
    .set({ status: 'failed' })
    .where(eq(schema.builds.id, branch.latestBuildId!))
    .run();
  const response = await context.decide(offer.id, 'take');
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_build_missing' });
});

it('takes an offer once when two requests race', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  let release!: () => void;
  let bothChecking!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const both = new Promise<void>((resolve) => (bothChecking = resolve));
  let checks = 0;
  context.runtime.checkRights = vi.fn(async () => {
    checks += 1;
    if (checks === 2) bothChecking();
    await gate;
    return [];
  });
  const first = context.decide(offer.id, 'take');
  const second = context.decide(offer.id, 'take');
  await both;
  release();
  expect((await Promise.all([first, second])).map((response) => response.status).sort()).toEqual([201, 409]);
  const branches = context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all();
  expect(branches.filter((branch) => branch.status === 'active')).toHaveLength(2);
});

it('does not take an offer declined while its rights are being checked', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const checking = new Promise<void>((resolve) => (started = resolve));
  context.runtime.checkRights = vi.fn(async () => {
    started();
    await gate;
    return [];
  });
  const pending = context.decide(offer.id, 'take');
  await checking;
  expect((await context.decide(offer.id, 'decline')).status).toBe(200);
  release();
  expect((await pending).status).toBe(409);
  expect(context.deps.db.select().from(schema.forkOffers).where(eq(schema.forkOffers.id, offer.id)).get()?.status).toBe(
    'declined',
  );
});

it('rechecks the target audience after checking offer rights', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  let started!: () => void;
  let finish!: () => void;
  const checking = new Promise<void>((resolve) => (started = resolve));
  const gate = new Promise<void>((resolve) => (finish = resolve));
  context.runtime.checkRights = vi.fn(async () => {
    started();
    await gate;
    return [];
  });
  const pending = context.decide(offer.id, 'take');
  await checking;
  context.deps.db.update(schema.games).set({ repoVisibility: 'private' }).where(eq(schema.games.id, ids.game)).run();
  finish();
  const response = await pending;
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_source_changed' });
});

it('does not report a decline when the offer decision was already claimed', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  context.deps.sqlite.exec(`CREATE TRIGGER competing_offer_take BEFORE UPDATE OF status ON fork_offers
    WHEN NEW.status = 'declined'
    BEGIN
      UPDATE fork_offers SET status = 'taken' WHERE id = OLD.id;
      SELECT RAISE(IGNORE);
    END`);
  const response = await context.decide(offer.id, 'decline');
  expect(response.status).toBe(409);
  expect(
    context.deps.db.select().from(schema.forkOffers).where(eq(schema.forkOffers.id, offer.id)).get()?.status,
  ).not.toBe('declined');
});

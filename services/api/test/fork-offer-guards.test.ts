import type { CommitResult, MergePlan, OfferedSave, SavedClash } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { landMergePlan, previewMergePlan, rollbackMergePlan } from '../src/branches/merge.js';
import { mergedVersions } from '../src/branches/merged-versions.js';
import { acquireLease } from '../src/design/lease.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { offerLander } from '../src/editor-commits/offers.js';
import { versionCommitter } from '../src/editor-commits/versions.js';
import { awaitCommit } from '../src/editor-commits/waiting.js';
import { requireUnreleasedNamed } from '../src/operator/unreleased-work.js';
import { forker } from './forks-offer-fixtures.js';
import { asUser } from './helpers.js';
import { ownRepositories } from './own-repositories.js';
import { ids, now } from './release-fixtures.js';

/* What somebody does while an offer is on its way into Main (#4912). */
afterEach(() => void vi.restoreAllMocks());

const fast: OfferedSave = {
  ...{ kind: 'preset', id: 'fast', name: 'Fast' },
  files: [
    {
      path: 'editor/presets/fast.json',
      content: JSON.stringify({ list: 'arena/settings', label: 'Fast', body: { values: { speed: 9 } } }),
    },
  ],
};
type World = Awaited<ReturnType<typeof ownRepositories>>;
const leaseOf = ({ deps }: World, branchId: string) => ({
  ...{ actor: ids.user, sessionId: 's' },
  token: acquireLease(deps.sqlite, { gameId: ids.game, branchId, userId: ids.user, sessionId: 's' }).token,
});

async function post({ app }: World, path: string, body: object = {}) {
  const response = await app.request(`/api/v1/games/${ids.game}/branches/main/merges${path}`, {
    ...{ method: 'POST', body: JSON.stringify(body) },
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
  });
  return { status: response.status, body: (await response.json()) as MergePlan & { error?: string } };
}

/** The owner took the offer: a version waits for it, and `into` brings it there. */
async function take(world: World) {
  const { deps, offer, decide } = world;
  const { id } = (await (await offer()).json()) as { id: string };
  const { plan } = (await (await decide(id, 'take')).json()) as { plan: MergePlan };
  const into = async () => {
    await previewMergePlan(deps.sqlite, getDesignRuntime(deps).source, ids.game, plan.id);
    await landMergePlan(
      ...([deps.sqlite, getDesignRuntime(deps).source, ids.game, plan.id] as const),
      leaseOf(world, plan.targetBranchId),
    );
  };
  return { plan, version: plan.targetBranchId, into };
}

async function takenVersion(landing: { saved?: SavedClash[]; saves?: OfferedSave[]; rebuild?: boolean }) {
  const world = await ownRepositories();
  const { deps, answers, commit, operations } = world;
  const { plan, version, into } = await take(world);
  await into();
  answers.land_offer = {
    ...{ ok: true, sha: 'b'.repeat(40) },
    landing: { saved: [], saves: [], rebuild: false, ...landing },
  };
  const start = (sourceBranchId = version) => post(world, '', { sourceBranchId });
  const land = async (id: string) => {
    await post(world, `/${id}/preview`);
    const { sessionId, token } = leaseOf(world, ids.main);
    return post(world, `/${id}/land`, { sessionId, token });
  };
  const during = (kind: string, work: () => void) =>
    commit.mockImplementation(async (op) => {
      operations.push(op);
      if (op.kind === kind) work();
      return answers[op.kind] ?? { ok: true, sha: 'd'.repeat(40) };
    });
  const preset = (label: string, body: string) => {
    const value = { label, body, updatedAt: now };
    deps.db
      .insert(schema.editorSaved)
      .values({ gameId: ids.game, kind: 'preset', id: 'fast', list: 'arena/settings', createdBy: ids.user, ...value })
      .onConflictDoUpdate({
        target: [schema.editorSaved.gameId, schema.editorSaved.kind, schema.editorSaved.id],
        set: value,
      })
      .run();
    awaitCommit(deps.db, ids.game, 'preset', 'fast');
  };
  const committed = () => deps.db.delete(schema.uncommittedSaves).run();
  const labels = () =>
    deps.db
      .select()
      .from(schema.editorSaved)
      .where(eq(schema.editorSaved.gameId, ids.game))
      .all()
      .map(({ label }) => label);
  const tell = vi.fn<(text: string) => Promise<boolean>>(async () => true);
  const tick = offerLander(deps, { commit: { execute: commit }, tell });
  const commitVersions = versionCommitter(deps, { commit: { execute: commit }, tell: async () => false });
  const merged = () =>
    mergedVersions(deps.sqlite, ids.main, 0, resolveBranch(deps.sqlite, ids.game, 'main').headRev).merged;
  return {
    ...world,
    world,
    plan,
    version,
    start,
    land,
    during,
    preset,
    committed,
    labels,
    tell,
    tick,
    commitVersions,
    merged,
  };
}

it('keeps a preset that reached git while the merge was checked', async () => {
  const { start, land, during, preset, committed, labels } = await takenVersion({ saves: [fast] });
  const { body: plan } = await start();
  preset('Mine', '{}');
  during('land_offer', committed);
  expect(await land(plan.id)).toEqual({ status: 409, body: { error: 'target_moved' } });
  expect(labels()).toEqual(['Mine']);
});

it('keeps a preset that was saved and reached git while the merge was checked', async () => {
  const { start, land, during, preset, committed, labels } = await takenVersion({ saves: [fast] });
  const { body: plan } = await start();
  during('land_offer', () => {
    preset('Mine', '{}');
    committed();
  });
  expect(await land(plan.id)).toEqual({ status: 409, body: { error: 'target_moved' } });
  expect(labels()).toEqual(['Mine']);
});

it('counts a choice only for the preset that its owner saw', async () => {
  const { world, start, land, preset, labels } = await takenVersion({ saves: [fast] });
  const choose = async () => {
    const { body: plan } = await start();
    await post(world, `/${plan.id}/conflicts/${plan.conflicts[0]!.id}`, { resolution: 'ours' });
    return plan.id;
  };
  preset('Mine', '{}');
  const early = await choose();
  preset('Mine, later', '{}');
  expect(await land(early)).toEqual({ status: 409, body: { error: 'target_moved' } });
  expect(labels()).toEqual(['Mine, later']);
  expect((await land(await choose())).status).toBe(200);
  expect(labels()).toEqual(['Fast']);
});

it('never says that a version is merged after an offer was undone in it', async () => {
  const { deps, world, plan, version, start, land, commitVersions, merged, tick } = await takenVersion({});
  await commitVersions(version);
  await rollbackMergePlan(deps.sqlite, getDesignRuntime(deps).source, ids.game, plan.id, leaseOf(world, version));
  const { body } = await start();
  expect(body.carries).toBeUndefined();
  expect((await land(body.id)).status).toBe(200);
  await tick();
  expect(merged()).toBeUndefined();
});

it('refuses a merge that was planned before its version took the offer', async () => {
  const world = await ownRepositories();
  const { deps } = world;
  const { version, into } = await take(world);
  const { body: early } = await post(world, '', { sourceBranchId: version });
  await into();
  await post(world, `/${early.id}/preview`);
  const { sessionId, token } = leaseOf(world, ids.main);
  expect(await post(world, `/${early.id}/land`, { sessionId, token })).toEqual({
    ...{ status: 409, body: { error: 'source_moved' } },
  });
  expect(resolveBranch(deps.sqlite, ids.game, 'main').headRev).toBe(0);
});

it.each([
  ['code', { rebuild: true }],
  ['a preset', { saves: [fast] }],
])('refuses to undo a merge that brought %s of an offer', async (_name, landing) => {
  const { world, start, land, tick } = await takenVersion(landing);
  const { body: plan } = await start();
  expect((await land(plan.id)).status).toBe(200);
  await tick();
  const { sessionId, token } = leaseOf(world, ids.main);
  expect(await post(world, `/${plan.id}/rollback`, { sessionId, token })).toEqual({
    ...{ status: 409, body: { error: 'merge_brought_offer' } },
  });
});

it('merges the next offer only when the one before is on Main in git', async () => {
  const { deps, world, answers, start, land, tick } = await takenVersion({ rebuild: true });
  answers.bring_offer = { ...answers.bring_offer!, sha: 'f'.repeat(40) } as CommitResult;
  const second = await take(world);
  await second.into();
  const { body: first } = await start();
  const { body: next } = await start(second.version);
  expect((await land(first.id)).status).toBe(200);
  const refused = { status: 409, body: { error: 'offer_waits_for_main' } };
  expect(await start(second.version)).toEqual(refused);
  expect(await land(next.id)).toEqual(refused);
  await tick();
  expect((await start(second.version)).status).toBe(201);
  expect(resolveBranch(deps.sqlite, ids.game, 'main').headRev).toBe(1);
});

it('takes an offer out of the repositories again when it could not be sent after all', async () => {
  const world = await ownRepositories();
  const { deps, forkId, commit, operations, answers, offer, rows } = world;
  const main = resolveBranch(deps.sqlite, forkId, 'main');
  commit.mockImplementation(async (op) => {
    operations.push(op);
    if (op.kind === 'compare_offer')
      appendTransaction(deps.sqlite, {
        ...{ gameId: forkId, branchId: main.id, baseRev: main.headRev, leaseToken: 0, actor: forker.userId },
        ...{ kind: 'system', label: 'x', baseBuildId: main.latestBuildId!, commands: [], inverse: [] },
        patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 2 }],
      });
    return answers[op.kind] ?? { ok: true, sha: 'd'.repeat(40) };
  });
  expect((await offer()).status).toBe(409);
  expect(operations.at(-1)).toMatchObject({ kind: 'drop_offer', gameId: ids.game, copyId: forkId });
  expect(rows()).toEqual([]);
});

it('sends what its owner chose of an asset with the merge, and names one that changed again', async () => {
  const clash = (id: string): SavedClash => ({
    ...{ kind: 'asset', id, name: id, here: 'changed', offered: 'changed', seen: `seen ${id}` },
  });
  const saved = [clash('sword'), clash('shield')];
  const { world, answers, operations, start, land, tick, tell } = await takenVersion({ saved });
  const { body: plan } = await start();
  for (const [at, resolution] of ['ours', 'theirs'].entries())
    await post(world, `/${plan.id}/conflicts/${plan.conflicts[at]!.id}`, { resolution });
  expect((await land(plan.id)).status).toBe(200);
  answers.land_offer = { ok: true, sha: 'b'.repeat(40), landing: { saved, saves: [], rebuild: false } };
  await tick();
  expect(operations.at(-1)).toMatchObject({ kind: 'land_offer', take: [{ id: 'sword', seen: 'seen sword' }] });
  expect(tell).toHaveBeenCalledOnce();
  expect(tell.mock.calls[0]![0]).toMatch(/kept: sword$/u);
});

it('names the offers in a repository before everyone can read it', async () => {
  const world = await takenVersion({});
  const { deps, answers, start, land, tick } = world;
  const offers = (name: string) => {
    try {
      requireUnreleasedNamed(deps.db, { owner: 'studio', name });
      return 0;
    } catch (error) {
      return (error as { details: { offers: unknown[] } }).details.offers.length;
    }
  };
  expect([offers('castle'), offers('spooky')]).toEqual([1, 1]);
  await land((await start()).body.id);
  await tick();
  expect([offers('castle'), offers('spooky')]).toEqual([0, 0]);

  answers.bring_offer = { ...answers.bring_offer!, sha: 'f'.repeat(40) } as CommitResult;
  await world.offer();
  expect([offers('castle'), offers('spooky')]).toEqual([1, 1]);
  deps.db.update(schema.forkOffers).set({ status: 'declined' }).where(eq(schema.forkOffers.status, 'offered')).run();
  expect([offers('castle'), offers('spooky')]).toEqual([0, 0]);
});

it.each([
  ['itself, where its version has no commit', 'public' as const],
  ['with the commit of its version', 'private' as const],
])('brings an offer into Main %s', async (_name, repoVisibility) => {
  const { deps, operations, start, land, tick } = await takenVersion({ rebuild: true });
  deps.db.update(schema.games).set({ repoVisibility }).where(eq(schema.games.id, ids.game)).run();
  const { body: plan } = await start();
  expect((await land(plan.id)).status).toBe(200);
  await tick();
  const landings = operations.filter(({ kind }) => kind === 'land_offer');
  const offer = repoVisibility === 'public' ? { offer: true } : {};
  const op = { kind: 'land_offer', gameId: ids.game, sha: plan.carries!.sha, ...offer };
  expect(landings).toEqual([{ ...op, check: true }, { ...op, check: true }, op]);
});

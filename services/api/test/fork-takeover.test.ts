import type { CommitOp, DesignDoc, MergePlan, OfferContents, SavedClash } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { createMergePlan, landMergePlan, previewMergePlan, resolveMergeConflict } from '../src/branches/merge.js';
import { setStatus } from '../src/branches/service.js';
import { acquireLease } from '../src/design/lease.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { snapshotAt } from '../src/design/snapshot.js';
import { resolveBranch } from '../src/design/store.js';
import { landInGit } from '../src/editor-commits/land-offer.js';
import { versionCommitter } from '../src/editor-commits/versions.js';
import * as alias from '../src/forks/alias-artifact.js';
import { offersAsCommits } from '../src/forks/offer-switch.js';
import { sceneryKnown } from '../src/forks/scenery-known.js';
import { unreleasedInRepository } from '../src/operator/unreleased-work.js';
import { foldSha, releaseId } from './forks-fixtures.js';
import { forker, viewer } from './forks-offer-fixtures.js';
import { asUser } from './helpers.js';
import { DIGEST, MAIN, ownRepositories } from './own-repositories.js';
import { ids, now } from './release-fixtures.js';

const TAKEN = 'f'.repeat(40);
const code: SavedClash = {
  ...{ kind: 'code', id: 'src/main.js', name: 'src/main.js', here: 'changed', offered: 'changed', seen: 'x' },
};
const contents: OfferContents = {
  ...{ values: 1, saved: [], assets: false, code: { files: ['src/main.js'], count: 1 } },
  ...{ history: { commits: [], count: 0 }, digest: DIGEST },
};

afterEach(() => {
  offersAsCommits.on = false;
  vi.restoreAllMocks();
});

/** The copy has gravity 4, the original released 9.8. `shared` is what both had last. */
async function world({
  shared = 4,
  others = [],
  own = [],
  saved = [],
}: { shared?: number; others?: number[]; own?: number[]; saved?: SavedClash[] } = {}) {
  const context = await ownRepositories();
  const { deps, forkId, answers, operations, app, commit } = context;
  const { source } = getDesignRuntime(deps);
  const { doc } = await snapshotAt(deps.sqlite, source, ids.main);
  const withGravity = (gravity: number) =>
    JSON.stringify({ ...doc, globals: { ...doc.globals, 'world.gravity': gravity } } satisfies DesignDoc);
  const known = { design: withGravity(shared), others: others.map(withGravity), own: own.map(withGravity) };
  answers.take_over = { ok: true, sha: TAKEN, contents };
  answers.compare_offer = { ok: true, sha: TAKEN, comparison: { ...known, saved } };
  const url = `/api/v1/games/${forkId}/takeover`;
  const read = async (userId = forker.userId) => {
    const response = await app.request(url, { headers: asUser(userId) });
    return { status: response.status, body: (await response.json()) as object };
  };
  const take = async (body = { releaseId } as object, userId = forker.userId) => {
    const headers = { ...asUser(userId), 'content-type': 'application/json' };
    const response = await app.request(url, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as { plan: MergePlan } };
  };
  const land = async ({ id, targetBranchId }: MergePlan) => {
    await previewMergePlan(deps.sqlite, source, forkId, id);
    const place = { gameId: forkId, branchId: targetBranchId, userId: forker.userId, sessionId: 's' };
    const { token } = acquireLease(deps.sqlite, place);
    await landMergePlan(deps.sqlite, source, forkId, id, { actor: forker.userId, sessionId: 's', token });
    await versionCommitter(deps, { commit: { execute: commit }, source })(targetBranchId);
  };
  const mergeIntoMain = async ({ targetBranchId }: MergePlan) => {
    const main = resolveBranch(deps.sqlite, forkId, 'main').id;
    const pair = { gameId: forkId, sourceBranchId: targetBranchId, targetBranchId: main };
    await land({ ...(await createMergePlan(deps.sqlite, source, pair)), targetBranchId: main });
  };
  const last = <K extends CommitOp['kind']>(kind: K) =>
    operations.filter((op): op is Extract<CommitOp, { kind: K }> => op.kind === kind).at(-1)!;
  const versions = () => deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, forkId)).all();
  return { ...context, read, take, land, mergeIntoMain, last, versions };
}

it('shows the copy’s maker what the original’s live release brings, and changes nothing', async () => {
  const { read, last, rows, forkId } = await world();
  expect(await read()).toEqual({ status: 200, body: { release: { id: releaseId, version: '1.0.0' }, contents } });
  expect(last('take_over')).toEqual({ kind: 'take_over', gameId: forkId, originalId: ids.game, sha: foldSha });
  expect(rows()).toEqual([]);
});

it('plans the release into a new version of the copy, and leaves its Main alone', async () => {
  const { deps, forkId, take, land, last, rows, versions } = await world();
  const before = resolveBranch(deps.sqlite, forkId, 'main');
  const { status, body } = await take();
  expect(status).toBe(201);
  const [row] = rows();
  expect(last('take_over')).toMatchObject({ offer: `offer/${row!.id}` });
  expect(last('compare_offer')).toEqual({
    ...{ kind: 'compare_offer', gameId: forkId, copyId: ids.game, offer: `offer/${row!.id}` },
    ...{ sha: TAKEN, digest: DIGEST, from: MAIN },
  });
  expect(body.plan).toMatchObject({ gameId: forkId, sourceGameId: ids.game, conflicts: [], offeredCommit: TAKEN });
  expect(row).toMatchObject({ sourceGameId: ids.game, targetGameId: forkId, status: 'taken', broughtAt: now });
  expect(versions().at(-1)).toMatchObject({ id: body.plan.targetBranchId, name: 'Spooky Castle 1.0.0' });

  await land(body.plan);
  const op = last('save_version');
  expect(op).toMatchObject({ gameId: forkId, from: MAIN, taken: { sha: TAKEN, keep: [] } });
  expect((JSON.parse(op.design) as DesignDoc).globals['world.gravity']).toBe(9.8);
  expect(resolveBranch(deps.sqlite, forkId, 'main')).toEqual(before);
});

it('asks about each value and file of code that both changed, and keeps what its maker kept', async () => {
  const { deps, forkId, take, land, last } = await world({ shared: 7, saved: [code] });
  const { plan } = (await take()).body;
  expect(plan.conflicts).toMatchObject([
    { path: '/globals/world.gravity', ours: { after: 9.8 }, theirs: { after: 4 } },
    { saved: code },
  ]);
  for (const { id } of plan.conflicts) resolveMergeConflict(deps.sqlite, forkId, plan.id, id, 'theirs');
  await land(plan);
  const op = last('save_version');
  expect(op.taken).toEqual({ sha: TAKEN, keep: ['code/src/main.js'] });
  expect((JSON.parse(op.design) as DesignDoc).globals['world.gravity']).toBe(4);
});

it('asks about a value that the copy’s maker offered and the original has otherwise, and not about one that was known', async () => {
  /* The copy offered its 4, the original's owner went back to the 9.8 that both had before. */
  const declined = await world({ shared: 4, own: [9.8] });
  expect((await declined.take()).body.plan.conflicts).toMatchObject([
    { path: '/globals/world.gravity', ours: { after: 9.8 }, theirs: { after: 4 } },
  ]);
  const known = await world({ shared: 7, others: [9.8] });
  expect((await known.take()).body.plan).toMatchObject({ conflicts: [], auto: [] });
});

it('compares scenery with what was exchanged last and is in the release, not with how the copy started', async () => {
  const { deps, forkId, take, land, mergeIntoMain } = await world();
  const { source } = getDesignRuntime(deps);
  const sides = { copyId: forkId, originalId: ids.game };
  const at = async (branchId: string, rev: number) => (await snapshotAt(deps.sqlite, source, branchId, rev)).doc;
  const copyMain = resolveBranch(deps.sqlite, forkId, 'main');
  const start = await at(copyMain.id, 0);
  const { plan } = (await take()).body;
  await land(plan);
  /* Not before it is in Main. */
  expect(await sceneryKnown(deps.sqlite, source, sides)).toEqual({ last: [start], own: [] });
  await mergeIntoMain(plan);
  const release = { branchId: ids.main, rev: plan.sourceHeadRev };
  const released = await at(ids.main, release.rev);
  for (const to of [{}, { release }])
    expect(await sceneryKnown(deps.sqlite, source, { ...sides, ...to })).toEqual({ last: [released], own: [] });

  /* An offer that the original took after that release: the takeover lacks it, whichever of the two came first. */
  const main = resolveBranch(deps.sqlite, ids.game, 'main');
  const values = { id: 'b_took', gameId: ids.game, name: 'took', gitRef: 'x', createdBy: ids.user, createdAt: now };
  deps.db
    .insert(schema.branches)
    .values({ ...values, status: 'merged' })
    .run();
  const [takeover] = deps.db.select().from(schema.forkOffers).all();
  const sent = { ...takeover!, id: 'offer_back', sourceGameId: forkId, sourceBranchId: copyMain.id, toRev: 0 };
  deps.db
    .insert(schema.forkOffers)
    .values({ ...sent, targetGameId: ids.game, targetBranchId: 'b_took' })
    .run();
  const landedRev = release.rev + 1;
  const [tx] = deps.db.select().from(schema.designTransactions).all();
  const landed = { ...tx!, id: 'tx_took', gameId: ids.game, branchId: main.id, rev: landedRev };
  deps.db.insert(schema.designTransactions).values(landed).run();
  const [merged] = deps.db.select().from(schema.mergePlans).all();
  const took = { ...merged!, id: 'merge_took', gameId: ids.game, sourceBranchId: 'b_took', targetBranchId: main.id };
  deps.db
    .insert(schema.mergePlans)
    .values({ ...took, landedTxId: 'tx_took', status: 'landed' })
    .run();
  expect(await sceneryKnown(deps.sqlite, source, { ...sides, release })).toEqual({ last: [released], own: [] });
  const later = { branchId: main.id, rev: landedRev };
  const both = await sceneryKnown(deps.sqlite, source, { ...sides, release: later });
  expect(both).toEqual({ last: [start, released], own: [released] });

  /* Offered from a version that started from a Main with the takeover: it held that one. */
  const copyNow = resolveBranch(deps.sqlite, forkId, 'main');
  const fork = { forkParentBranchId: copyNow.id, forkParentRev: copyNow.headRev };
  const version = { ...values, id: 'b_version', gameId: forkId, name: 'version', ...fork };
  deps.db
    .insert(schema.branches)
    .values({ ...version, status: 'active' })
    .run();
  const isBack = eq(schema.forkOffers.id, 'offer_back');
  deps.db.update(schema.forkOffers).set({ sourceBranchId: 'b_version' }).where(isBack).run();
  const offered = await at('b_version', 0);
  expect(await sceneryKnown(deps.sqlite, source, sides)).toEqual({ last: [offered], own: [] });
  expect(await sceneryKnown(deps.sqlite, source, { ...sides, release: later })).toEqual({
    ...{ last: [offered], own: [released] },
  });
});

it('leaves nothing in the copy when the released design can’t be read', async () => {
  const { take, rows, kinds } = await world();
  vi.spyOn(alias, 'releasedDesign').mockRejectedValue(new Error('gone'));
  expect((await take()).status).toBe(500);
  expect(rows()).toEqual([]);
  expect(kinds()).not.toContain('take_over');
});

it('opens the same version when it is pressed twice, and a new one after that was archived', async () => {
  const { deps, take, rows, last, operations } = await world();
  const [one, two] = await Promise.all([take(), take()]);
  expect(two.body.plan.id).toBe(one.body.plan.id);
  expect(rows()).toHaveLength(1);
  /* What the second one brought is gone again. */
  expect(last('drop_offer').offer).not.toBe(`offer/${rows()[0]!.id}`);
  const before = operations.length;
  expect((await take()).body.plan.id).toBe(one.body.plan.id);
  expect(operations).toHaveLength(before);
  setStatus(deps.sqlite, one.body.plan.targetBranchId, 'archived');
  expect((await take()).body.plan.id).not.toBe(one.body.plan.id);
});

it('tells git of each direction what went the other way', async () => {
  const { deps, forkId, take, land, offer, last, answers } = await world();
  const { plan } = (await take()).body;
  await land(plan);
  answers.bring_offer = { ok: true, sha: 'e'.repeat(40), contents };
  expect((await offer()).status).toBe(201);
  expect(last('bring_offer')).toMatchObject({ takeovers: [TAKEN] });
  deps.db.update(schema.forkOffers).set({ status: 'taken' }).where(eq(schema.forkOffers.sourceGameId, forkId)).run();
  setStatus(deps.sqlite, plan.targetBranchId, 'archived');
  await take();
  expect(last('take_over')).toMatchObject({ taken: ['e'.repeat(40)], takeovers: [TAKEN] });
});

it('takes nothing over while the switch is off, or without a repository for each', async () => {
  const { read, take, set, forkId, operations } = await world();
  const before = operations.length;
  const refused = { status: 409, body: { error: 'takeover_not_in_git' } };
  offersAsCommits.on = false;
  expect([(await read()).body, await take()]).toMatchObject([{ contents: null }, refused]);
  offersAsCommits.on = true;
  set(forkId, { githubPath: 'games/spooky' });
  expect([(await read()).body, await take()]).toMatchObject([{ contents: null }, refused]);
  expect(operations).toHaveLength(before);
});

it('is for who made the copy and may copy the original now, and only for the release they saw', async () => {
  const { read, take, set, rows } = await world();
  expect((await read(viewer.userId)).status).not.toBe(200);
  expect((await take({ releaseId }, viewer.userId)).status).not.toBe(201);
  expect(await take({ releaseId: 'older' })).toEqual({ status: 409, body: { error: 'takeover_release_changed' } });
  set(ids.game, { forkable: false });
  expect(await take()).toEqual({ status: 403, body: { error: 'not_forkable' } });
  set(ids.game, { forkable: true, publishedReleaseId: null });
  expect(await read()).toEqual({ status: 409, body: { error: 'not_published' } });
  expect(rows()).toEqual([]);
});

it('leaves nothing behind when the release can’t be taken over', async () => {
  const { runtime, answers, take, rows, kinds, versions } = await world();
  const before = versions().length;
  const verdict = { allowed: false, reasons: [{ code: 'rights' as const, detail: 'not here' }] };
  answers.take_over = { ok: false, verdict };
  expect(await take()).toEqual({ status: 422, body: { verdict } });
  answers.take_over = { ok: true, sha: foldSha, contents: { ...contents, values: 0, code: { files: [], count: 0 } } };
  expect(await take()).toEqual({ status: 422, body: { error: 'no_change' } });
  answers.take_over = { ok: true, sha: TAKEN, contents };
  answers.compare_offer = { ok: false, verdict };
  expect(await take()).toEqual({ status: 422, body: { verdict } });
  expect(kinds().at(-1)).toBe('drop_offer');
  vi.spyOn(runtime, 'checkRights').mockResolvedValue([{ detail: 'a paid picture' } as never]);
  expect((await take()).status).toBe(422);
  expect([rows(), versions().length]).toEqual([[], before]);
});

it('names it as work that waits in the copy’s repository, and not in the original’s', async () => {
  const { deps, forkId, take } = await world();
  await take();
  const waiting = (id: string) => unreleasedInRepository(deps.db, eq(schema.games.id, id)).offers;
  expect([waiting(forkId).length, waiting(ids.game).length]).toEqual([1, 0]);
});

it('puts the original’s code into Main only when its maker chose it there', async () => {
  const { deps, forkId, take, land, commit, last } = await world();
  const { plan } = (await take()).body;
  await land(plan);
  const conflict = (resolution: 'ours' | 'theirs', id: string) => ({
    ...{ id: 'conflict_01ARZ3NDEKTSV4RRFFQ69G5FAV', path: `/saved/code/${id}`, kind: 'both_changed' as const },
    ...{ ours: 'deleted' as const, theirs: 'deleted' as const, saved: { ...code, id }, resolution },
  });
  const conflicts = [conflict('ours', 'src/a.js'), conflict('theirs', 'src/b.js')];
  const carried = { ...plan, conflicts, carries: { sha: TAKEN, offer: true } };
  deps.sqlite.prepare('UPDATE merge_plans SET plan_json = ? WHERE id = ?').run(JSON.stringify(carried), plan.id);
  await landInGit(deps, { commit: { execute: commit }, tell: async () => false }, plan.id);
  expect(last('land_offer')).toMatchObject({ gameId: forkId, take: [{ id: 'src/a.js', seen: 'x' }] });
});

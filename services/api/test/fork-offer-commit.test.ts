import type { CommitOp, CommitResult, DesignDoc, OfferContents } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { createBranch } from '../src/branches/service.js';
import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { offerDropper } from '../src/editor-commits/offers.js';
import { awaitCommit } from '../src/editor-commits/waiting.js';
import { offersAsCommits } from '../src/forks/offer-switch.js';
import { forker, offeredWorld, viewer } from './forks-offer-fixtures.js';
import { asUser } from './helpers.js';
import { ids, now } from './release-fixtures.js';

type BringOffer = Extract<CommitOp, { kind: 'bring_offer' }>;
const OFFERED = 'e'.repeat(40);
const contents: OfferContents = {
  ...{ values: 1, assets: false, saved: [{ kind: 'scene', name: 'Well', change: 'new' }] },
  code: { files: ['src/main.js'], count: 1 },
  history: { commits: [{ subject: 'editor: save spooky', at: now }], count: 1 },
};
const refusal: CommitResult = { ok: false, verdict: { allowed: false, reasons: [{ code: 'denylist', detail: 'no' }] } };

beforeEach(() => {
  offersAsCommits.on = true;
});
afterEach(() => {
  offersAsCommits.on = false;
});

/** A copy and its original, each with a repository of its own. */
async function ownRepositories() {
  const context = await offeredWorld();
  const { deps, forkId, commit, operations } = context;
  const place = (id: string, githubRepo: string) =>
    deps.db
      .update(schema.games)
      .set({ githubOwner: 'studio', githubRepo, githubPath: '', repoVisibility: 'private' })
      .where(eq(schema.games.id, id))
      .run();
  place(ids.game, 'castle');
  place(forkId, 'spooky');
  const answers: Partial<Record<CommitOp['kind'], CommitResult>> = { bring_offer: { ok: true, sha: OFFERED } };
  commit.mockImplementation(async (op) => {
    operations.push(op);
    return answers[op.kind] ?? { ok: true, sha: 'd'.repeat(40) };
  });
  const rows = () => deps.db.select().from(schema.forkOffers).all();
  const set = (id: string, values: Partial<typeof schema.games.$inferInsert>) =>
    deps.db.update(schema.games).set(values).where(eq(schema.games.id, id)).run();
  const offerable = async () => {
    const response = await context.app.request(`/api/v1/games/${forkId}/offerable`, {
      headers: asUser(forker.userId),
    });
    return (await response.json()) as { versions: { name: string; blocked: string | null }[]; becomesPublic: boolean };
  };
  const other = ['create_game', 'update_asset_allowlist'];
  const kinds = () => operations.map(({ kind }) => kind).filter((kind) => !other.includes(kind));
  const brought = () => operations.filter((op): op is BringOffer => op.kind === 'bring_offer');
  return { ...context, answers, rows, set, offerable, kinds, brought };
}

it('brings what is offered into the original’s repository, after what still waited for its commit', async () => {
  const { deps, forkId, offer, rows, kinds, brought } = await ownRepositories();
  awaitCommit(deps.db, forkId, 'preset', 'fast');
  expect((await offer({ title: 'Kevin’s lighter gravity' })).status).toBe(201);
  expect(kinds()).toEqual(['save_editor_files', 'bring_offer']);
  const [op] = brought();
  const [row] = rows();
  expect(op).toMatchObject({ gameId: ids.game, copyId: forkId, offer: `offer/${row!.id}` });
  expect(op).not.toHaveProperty('from');
  expect((JSON.parse(op!.design) as DesignDoc).globals['world.gravity']).toBe(4);
  expect(JSON.stringify(op)).not.toMatch(/kevin|maker/iu);
  expect(row).toMatchObject({ offeredCommit: OFFERED, broughtAt: now });
});

it('works as before while the switch is off', async () => {
  const { answers, offer, offerable, rows, set, brought } = await ownRepositories();
  offersAsCommits.on = false;
  answers.bring_offer = refusal;
  set(ids.game, { repoVisibility: 'public' });
  expect((await offerable()).becomesPublic).toBe(false);
  expect((await offer()).status).toBe(201);
  expect(brought()).toEqual([]);
  expect(rows()).toMatchObject([{ offeredCommit: null }]);
});

it('doesn’t send an offer that would hold less than its maker sees', async () => {
  const { deps, forkId, answers, offer, rows, brought } = await ownRepositories();
  awaitCommit(deps.db, forkId, 'preset', 'fast');
  answers.save_editor_files = refusal;
  const waiting = await offer();
  expect([waiting.status, await waiting.json()]).toEqual([409, { error: 'offer_saves_waiting' }]);
  expect([brought(), rows()]).toEqual([[], []]);

  delete answers.save_editor_files;
  answers.bring_offer = refusal;
  expect(await (await offer()).json()).toEqual({ error: 'offer_not_committed' });
  expect(rows()).toEqual([]);
});

it('offers a version from where its own branch stands', async () => {
  const { deps, forkId, offer, offerable, kinds, brought } = await ownRepositories();
  const { id } = createBranch(deps.sqlite, {
    ...{ gameId: forkId, name: 'Night sky', userId: forker.userId, forkGitSha: '1'.repeat(40) },
  });
  const { latestBuildId } = resolveBranch(deps.sqlite, forkId, id);
  appendTransaction(deps.sqlite, {
    ...{ gameId: forkId, branchId: id, baseRev: 0, leaseToken: 0, actor: forker.userId, kind: 'system' },
    ...{ label: 'Change', baseBuildId: latestBuildId!, commands: [], inverse: [] },
    patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 2 }],
  });
  expect((await offer({ branchId: id })).status).toBe(201);
  expect(kinds()).toEqual(['save_version', 'bring_offer']);
  expect(brought()[0]).toMatchObject({ from: 'd'.repeat(40) });

  deps.db.update(schema.branches).set({ changedOutsideAt: now }).where(eq(schema.branches.id, id)).run();
  expect((await offerable()).versions).toMatchObject([{ blocked: null }, { blocked: 'changed_outside' }]);
});

it('keeps one offer when the same is sent again', async () => {
  const { answers, offer, rows, brought } = await ownRepositories();
  const first = (await (await offer()).json()) as { id: string };
  expect(await (await offer()).json()).toMatchObject({ id: first.id });
  expect(brought()[1]).toMatchObject({ waiting: OFFERED });
  expect(rows()).toHaveLength(1);

  answers.bring_offer = { ok: true, sha: 'f'.repeat(40) };
  await offer();
  expect(rows()).toHaveLength(2);
});

it('tells the maker of a private copy before sending when everyone can read the original', async () => {
  const { answers, set, offer, offerable, rows } = await ownRepositories();
  expect((await offerable()).becomesPublic).toBe(false);
  set(ids.game, { repoVisibility: 'public' });
  answers.bring_offer = { ok: true, sha: OFFERED, stays: true };
  expect((await offerable()).becomesPublic).toBe(true);
  await offer();
  expect(rows()).toMatchObject([{ offeredCommit: OFFERED, broughtAt: null }]);
});

it('keeps today’s way for a copy that git can’t compare with its original', async () => {
  const other = await ownRepositories();
  other.answers.bring_offer = { ...refusal, unrelated: true } as CommitResult;
  const sent = (await (await other.offer()).json()) as { id: string };
  expect(other.rows()).toMatchObject([{ offeredCommit: null, broughtAt: null }]);
  other.set(ids.game, { githubPath: null });
  expect((await other.decide(sent.id, 'take')).status).toBe(201);

  /* What is unreleased stays out of a copy's repository that everyone can read, so git doesn't hold all of it. */
  const open = await ownRepositories();
  open.set(open.forkId, { repoVisibility: 'public' });
  expect((await open.offer()).status).toBe(201);
  expect(open.brought()).toEqual([]);
});

it('says to the maker before sending, and to the owner, what is in the offer', async () => {
  const { app, deps, forkId, answers, offer, offersOf, decide, rows, brought } = await ownRepositories();
  answers.read_offer = { ok: true, sha: OFFERED, contents };
  answers.bring_offer = { ok: true, sha: OFFERED, contents };
  const read = (userId: string) => app.request(`/api/v1/games/${forkId}/offerable/main`, { headers: asUser(userId) });
  expect(await (await read(forker.userId)).json()).toEqual({ contents });
  expect((await read(viewer.userId)).status).not.toBe(200);
  expect([rows(), brought()]).toEqual([[], []]);

  const { id } = (await (await offer()).json()) as { id: string };
  expect(await offersOf(ids.user)).toMatchObject([{ id, contents, leftOut: { changes: [], checked: true } }]);
  expect((await offersOf(ids.user))[0]).not.toHaveProperty('senderLostAccess');

  /* Its maker lost the copy since then. */
  deps.db.update(schema.games).set({ ownerId: viewer.userId }).where(eq(schema.games.id, forkId)).run();
  expect(await offersOf(ids.user)).toMatchObject([{ id, contents, senderLostAccess: true }]);
  expect((await decide(id, 'take')).status).toBe(409);
  expect((await decide(id, 'decline')).status).toBe(200);
});

it('takes a declined offer out of the repositories, and tries until that works', async () => {
  const { deps, commit, answers, offer, decide, rows, kinds } = await ownRepositories();
  const { id } = (await (await offer()).json()) as { id: string };
  let clock = Date.parse(now);
  const tick = offerDropper(deps, { commit: { execute: commit }, now: () => clock });
  await tick();
  expect((await decide(id, 'decline')).status).toBe(200);
  answers.drop_offer = refusal;
  await tick();
  await tick();
  expect(kinds()).toEqual(['bring_offer', 'drop_offer']);
  expect(rows()[0]!.offeredCommit).toBe(OFFERED);

  delete answers.drop_offer;
  clock += 60_000;
  await tick();
  await tick();
  expect(commit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'drop_offer', offer: `offer/${id}` }));
  expect(kinds()).toHaveLength(3);
  expect(rows()[0]).toMatchObject({ status: 'declined', offeredCommit: null });
});

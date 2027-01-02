import type { CommitResult, DesignDoc, OfferContents } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { createBranch } from '../src/branches/service.js';
import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { offerDropper } from '../src/editor-commits/offers.js';
import { awaitCommit } from '../src/editor-commits/waiting.js';
import { offersAsCommits } from '../src/forks/offer-switch.js';
import { forker, viewer } from './forks-offer-fixtures.js';
import { asUser } from './helpers.js';
import { DIGEST, OFFERED, ownRepositories } from './own-repositories.js';
import { ids, now } from './release-fixtures.js';

const contents: OfferContents = {
  ...{ values: 1, assets: false, saved: [{ kind: 'scene', name: 'Well', change: 'new' }] },
  code: { files: ['src/main.js'], count: 1 },
  history: { commits: [{ subject: 'editor: save spooky', at: now }], count: 1 },
  digest: DIGEST,
};
const refusal: CommitResult = { ok: false, verdict: { allowed: false, reasons: [{ code: 'denylist', detail: 'no' }] } };

afterEach(() => {
  offersAsCommits.on = false;
  vi.restoreAllMocks();
});

it('brings what is offered into the original’s repository, after what still waited for its commit', async () => {
  const { deps, forkId, set, offer, rows, kinds, brought } = await ownRepositories();
  awaitCommit(deps.db, forkId, 'preset', 'fast');
  expect((await offer({ title: 'Kevin’s lighter gravity' })).status).toBe(201);
  expect(kinds()).toEqual(['save_editor_files', 'bring_offer']);
  const [op] = brought();
  const [row] = rows();
  expect(op).toMatchObject({ gameId: ids.game, copyId: forkId, offer: `offer/${row!.id}` });
  expect(op).not.toHaveProperty('from');
  expect(op).toHaveProperty('unreleased', true);
  expect((JSON.parse(op!.design) as DesignDoc).globals['world.gravity']).toBe(4);
  expect(JSON.stringify(op)).not.toMatch(/kevin|maker/iu);
  expect(row).toMatchObject({ offeredCommit: OFFERED, broughtAt: now });
  /* Its owner lets everyone read what isn't released yet. */
  set(forkId, { unreleasedInGit: true });
  await offer();
  expect(brought()[1]).not.toHaveProperty('unreleased');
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

  answers.bring_offer = { ...answers.bring_offer!, sha: 'f'.repeat(40) } as CommitResult;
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

it('offers what the design does not count, and refuses an offer of nothing', async () => {
  const { deps, forkId, answers, offer, offerable, rows, kinds } = await ownRepositories();
  /* Main without a change of the design. */
  deps.db.update(schema.branches).set({ headRev: 0 }).where(eq(schema.branches.gameId, forkId)).run();
  expect((await offerable()).versions).toMatchObject([{ name: 'main', fromRev: 1, blocked: null }]);
  answers.bring_offer = { ok: true, sha: OFFERED, contents: { ...contents, values: 0 } };
  expect((await offer()).status).toBe(201);
  expect(rows()).toMatchObject([{ fromRev: 1, toRev: 0, offeredCommit: OFFERED }]);

  const nothing: OfferContents = { ...contents, values: 0, saved: [], code: { files: [], count: 0 } };
  answers.bring_offer = { ok: true, sha: 'f'.repeat(40), contents: nothing };
  expect(await (await offer()).json()).toEqual({ error: 'no_change' });
  expect(kinds().at(-1)).toBe('drop_offer');
  expect(rows()).toHaveLength(1);
});

it('tells the maker before sending what the owner could not take, and leaves nothing of it', async () => {
  const { answers, offer, rows, kinds } = await ownRepositories();
  answers.compare_offer = { ...refusal, clashes: ['src/main.js'] } as CommitResult;
  const refused = await offer();
  expect([refused.status, await refused.json()]).toEqual([
    409,
    { error: 'offer_code_clash', clashes: ['src/main.js'] },
  ]);
  expect(kinds()).toEqual(['bring_offer', 'drop_offer']);
  expect(rows()).toEqual([]);
});

it('tells the maker what the original may not hold, before anything is sent', async () => {
  const { answers, offer, rows, kinds } = await ownRepositories();
  const reasons = [{ code: 'secret' as const, path: 'src/key.js', detail: 'looks like a key' }];
  answers.bring_offer = { ok: false, verdict: { allowed: false, reasons } };
  const refused = await offer();
  expect([refused.status, await refused.json()]).toEqual([422, { verdict: { allowed: false, reasons } }]);
  expect(kinds()).toEqual(['bring_offer']);
  expect(rows()).toEqual([]);
});

it('says which offers the original took, so that the next one goes on from there', async () => {
  const { deps, answers, offer, rows, brought } = await ownRepositories();
  await offer();
  expect(brought()[0]).not.toHaveProperty('taken');
  deps.db.update(schema.forkOffers).set({ status: 'declined', decidedAt: now }).run();
  answers.bring_offer = { ...answers.bring_offer!, sha: 'f'.repeat(40) } as CommitResult;
  await offer();
  expect(brought()[1]).not.toHaveProperty('taken');
  const [, second] = rows();
  deps.db.update(schema.forkOffers).set({ status: 'taken' }).where(eq(schema.forkOffers.id, second!.id)).run();
  await offer();
  expect(brought()[2]).toMatchObject({ taken: ['f'.repeat(40)] });
});

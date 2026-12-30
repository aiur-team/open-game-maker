import type { CommitOp, CommitResult, DesignDoc, MergePlan, SavedClash } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import * as forkSha from '../src/branches/fork-sha.js';
import { landMergePlan, previewMergePlan, resolveMergeConflict } from '../src/branches/merge.js';
import { acquireLease } from '../src/design/lease.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { snapshotAt } from '../src/design/snapshot.js';
import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { versionCommitter } from '../src/editor-commits/versions.js';
import { offersAsCommits } from '../src/forks/offer-switch.js';
import { OFFERED, ownRepositories } from './own-repositories.js';
import { ids, now, setGravity } from './release-fixtures.js';

type SaveVersion = Extract<CommitOp, { kind: 'save_version' }>;
const MAIN = 'a'.repeat(40);
const cave: SavedClash = { kind: 'scene', id: 'cave', name: 'Old well', here: 'deleted', offered: 'changed' };

beforeEach(() => {
  offersAsCommits.on = true;
  vi.spyOn(forkSha, 'forkGitShaFor').mockResolvedValue(MAIN);
});
afterEach(() => {
  offersAsCommits.on = false;
  vi.restoreAllMocks();
});

/** An offer of gravity 4 that waits. `shared` changes the last design that both have, `mine` what the original has now. */
async function waiting({
  shared = {},
  mine,
  saved = [],
}: { shared?: object; mine?: number; saved?: SavedClash[] } = {}) {
  const context = await ownRepositories();
  const { deps, answers, offer, decide, operations, rows, commit } = context;
  const { source } = getDesignRuntime(deps);
  const { doc } = await snapshotAt(deps.sqlite, source, ids.main);
  const design: DesignDoc = { ...doc, globals: { ...doc.globals, ...shared } };
  if (mine !== undefined)
    appendTransaction(deps.sqlite, {
      ...{ gameId: ids.game, branchId: ids.main, baseRev: 0, leaseToken: 0, actor: ids.user, kind: 'system' },
      ...{ label: 'Change', baseBuildId: ids.build, inverse: [] },
      ...(setGravity(mine) as Pick<Parameters<typeof appendTransaction>[1], 'commands' | 'patches'>),
    });
  answers.compare_offer = { ok: true, sha: OFFERED, comparison: { design: JSON.stringify(design), saved } };
  const { id } = (await (await offer()).json()) as { id: string };
  const take = async () => {
    const response = await decide(id, 'take');
    return { status: response.status, body: (await response.json()) as { plan: MergePlan } };
  };
  const land = async ({ id: planId, targetBranchId }: MergePlan) => {
    await previewMergePlan(deps.sqlite, source, ids.game, planId);
    const place = { gameId: ids.game, branchId: targetBranchId, userId: ids.user, sessionId: 's' };
    const { token } = acquireLease(deps.sqlite, place);
    await landMergePlan(deps.sqlite, source, ids.game, planId, { actor: ids.user, sessionId: 's', token });
    await versionCommitter(deps, { commit: { execute: commit }, source })(targetBranchId);
    return operations.filter((op): op is SaveVersion => op.kind === 'save_version').at(-1)!;
  };
  return { ...context, id, take, land, status: () => rows()[0]!.status };
}

it('asks nothing when the original did not change what is offered, and commits the version with the offer in it', async () => {
  const { id, deps, take, land, operations, rows, forkId } = await waiting();
  const { body } = await take();
  expect(operations.at(-1)).toEqual({
    ...{ kind: 'compare_offer', gameId: ids.game, copyId: forkId, offer: `offer/${id}`, sha: OFFERED, from: MAIN },
  });
  expect(body.plan).toMatchObject({ conflicts: [], status: 'planned', offeredCommit: OFFERED });
  expect(rows()).toMatchObject([{ status: 'taken', broughtAt: now }]);

  const op = await land(body.plan);
  expect(op).toMatchObject({ from: MAIN, taken: { sha: OFFERED, keep: [] } });
  expect(op).not.toHaveProperty('merged');
  expect((JSON.parse(op.design) as DesignDoc).globals['world.gravity']).toBe(4);
  expect(resolveBranch(deps.sqlite, ids.game, 'main').headRev).toBe(0);
});

it('asks about a value that both changed since the last commit that both have', async () => {
  const { take } = await waiting({ mine: 7 });
  expect((await take()).body.plan).toMatchObject({
    auto: [],
    conflicts: [{ path: '/globals/world.gravity', ours: { after: 4 }, theirs: { after: 7 } }],
  });
});

it('asks nothing again that the owner decided about an earlier offer', async () => {
  /* The earlier offer had the same gravity, and the owner went on with another. */
  const { take } = await waiting({ shared: { 'world.gravity': 4 }, mine: 7 });
  expect((await take()).body.plan).toMatchObject({ auto: [], conflicts: [] });
});

it('lets the owner choose between two scenes as a whole, and commits that choice', async () => {
  const { deps, take, land } = await waiting({ saved: [cave] });
  const { plan } = (await take()).body;
  expect(plan).toMatchObject({ status: 'resolving', conflicts: [{ saved: cave, theirs: { after: 'Deleted' } }] });
  const choose = (resolution: 'theirs' | 'both') =>
    resolveMergeConflict(deps.sqlite, ids.game, plan.id, plan.conflicts[0]!.id, resolution);
  expect(() => choose('both')).toThrow();
  choose('theirs');
  const op = await land(plan);
  expect(op.taken).toEqual({ sha: OFFERED, keep: ['scene/cave'] });
  expect(op.design).not.toContain('cave');
});

const refusal = (more: object): CommitResult => ({
  ok: false,
  verdict: { allowed: false, reasons: [{ code: 'rights', path: 'assets.lock.json', detail: 'castle: private' }] },
  ...more,
});

it('leaves an offer open that can’t be taken now, and says why', async () => {
  const { deps, answers, take, status } = await waiting();
  const versions = () => deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all();
  answers.compare_offer = refusal({ clashes: ['src/main.js'] });
  expect(await take()).toEqual({ status: 409, body: { error: 'offer_code_clash', clashes: ['src/main.js'] } });
  answers.compare_offer = refusal({});
  expect(await take()).toMatchObject({ status: 422, body: { verdict: { reasons: [{ detail: 'castle: private' }] } } });
  const limited = { allowed: false, reasons: [{ code: 'denylist' as const, detail: 'github rate limited' }] };
  answers.compare_offer = { ok: false, verdict: limited };
  expect(await take()).toEqual({ status: 409, body: { error: 'offer_not_committed' } });
  expect([status(), versions().length]).toEqual(['offered', 1]);
});

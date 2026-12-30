import type { CommitOp, CommitResult, DesignDoc } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { archiveBranch, createBranch, renameBranch } from '../src/branches/service.js';
import { appendBuildSwitch, appendTransaction } from '../src/design/store.js';
import { versionCommitter } from '../src/editor-commits/versions.js';
import { asUser, makeApp } from './helpers.js';
import { ids, insertBuild, now, publish, setGravity, setup, sha } from './release-fixtures.js';

type SaveVersion = Extract<CommitOp, { kind: 'save_version' }>;
const START = '1'.repeat(40);
const commitAt = (count: number) => count.toString(16).padStart(40, '0');

function studio() {
  const { deps, source, commit } = setup();
  insertBuild(deps, source);
  deps.db.update(schema.games).set({ githubOwner: 'instance', githubRepo: 'games' }).run();
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).run();
  let count = 0;
  const execute = vi.fn<(op: CommitOp) => Promise<CommitResult>>(async () => ({ ok: true, sha: commitAt(++count) }));
  const tell = vi.fn<(text: string) => Promise<boolean>>(async () => true);
  let clock = Date.parse(now);
  const tick = versionCommitter(deps, { commit: { execute }, now: () => clock, tell, source });
  const start = (name: string, fromBranchId?: string) =>
    createBranch(deps.sqlite, { gameId: ids.game, name, userId: ids.user, forkGitSha: START, fromBranchId });
  const row = (id: string) => deps.db.select().from(schema.branches).where(eq(schema.branches.id, id)).get()!;
  const change = (branchId: string, gravity: number) => ({
    ...{ gameId: ids.game, branchId, baseRev: row(branchId).headRev, leaseToken: 0, actor: ids.user },
    ...{ kind: 'system' as const, label: 'Change', baseBuildId: ids.build, inverse: [] },
    ...(setGravity(gravity) as Pick<Parameters<typeof appendTransaction>[1], 'commands' | 'patches'>),
  });
  return {
    ...{ deps, source, commit, execute, tell, tick, start, row },
    save: (branchId: string, gravity: number) =>
      appendTransaction(deps.sqlite, change(branchId, gravity), { now: new Date(clock) }),
    switchBuild(branchId: string, buildId: string) {
      insertBuild(deps, source, { id: buildId, branchId });
      const args = { from: ids.build, to: buildId };
      const commands = [{ op: 'invoke' as const, command: 'build.switch', args }];
      appendBuildSwitch(deps.sqlite, { ...change(branchId, 0), commands, patches: [] }, buildId);
    },
    async later(minutes: number) {
      clock += minutes * 60_000;
      await tick();
    },
    committed: () => execute.mock.calls.map(([op]) => op as SaveVersion),
  };
}
const gravityOf = (op: SaveVersion) => (JSON.parse(op.design) as DesignDoc).globals['world.gravity'];

it('commits only a version that was changed, and nobody’s name', async () => {
  const { deps, start, save, tick, committed, row } = studio();
  const version = start('Kevin tries');
  save(ids.main, 2);
  await tick();
  expect(committed()).toEqual([]);

  save(version.id, 3);
  save(version.id, 4);
  await tick();
  const [first] = committed();
  expect(first).toMatchObject({ kind: 'save_version', branch: `branch/${version.id}`, from: START });
  expect([first!.head, gravityOf(first!)]).toEqual([undefined, 4]);
  expect(JSON.stringify(first)).not.toMatch(/kevin|creator/iu);
  expect(row(version.id)).toMatchObject({ gitSha: commitAt(1), gitRev: 2 });

  renameBranch(deps.sqlite, ids.game, version.id, 'Another name');
  await tick();
  expect(committed()).toHaveLength(1);
  save(version.id, 5);
  await tick();
  expect(committed()[1]).toMatchObject({ branch: `branch/${version.id}`, head: commitAt(1) });
});

it('commits the last changes of a version that was archived meanwhile', async () => {
  const { deps, start, save, tick, committed } = studio();
  const version = start('Done');
  save(version.id, 3);
  archiveBranch(deps.sqlite, ids.game, version.id);
  await tick();
  expect(committed().map(gravityOf)).toEqual([3]);
});

it('goes on from the build that a version moved to, also in one made from it', async () => {
  const { start, switchBuild, tick, committed, save } = studio();
  const version = start('Moved');
  switchBuild(version.id, ids.build2);
  await tick();
  expect(committed()[0]!.from).toBe(sha);
  const child = start('From the moved one', version.id);
  save(child.id, 3);
  await tick();
  expect(committed()[1]).toMatchObject({ branch: `branch/${child.id}`, from: sha });
});

it('keeps saving a version that somebody pushed to, and says so to the maker and the operator', async () => {
  const { deps, start, save, execute, tell, tick, later, committed, row } = studio();
  const version = start('Shared');
  const outside: CommitResult = {
    ...{ ok: false, outside: true },
    verdict: { allowed: false, reasons: [{ code: 'denylist', detail: 'somebody else pushed' }] },
  };
  execute.mockResolvedValue(outside);
  save(version.id, 3);
  await tick();
  expect(tell.mock.calls).toEqual([[expect.stringMatching(`version ${version.id} .* is no longer committed`)]]);

  const { app } = await makeApp(deps);
  const listed = async () => {
    const response = await app.request(`/api/v1/games/${ids.game}/branches`, { headers: asUser(ids.user) });
    const { branches } = (await response.json()) as { branches: { id: string; changedOutside?: string }[] };
    return branches.filter(({ changedOutside }) => changedOutside).map(({ id }) => id);
  };
  expect(await listed()).toEqual([version.id]);
  save(version.id, 4);
  expect(row(version.id)).toMatchObject({ headRev: 2, gitRev: 0 });
  await later(90);
  expect(tell).toHaveBeenCalledOnce();

  /* They took it back. */
  execute.mockResolvedValue({ ok: true, sha: START });
  await later(10);
  expect(gravityOf(committed().at(-1)!)).toBe(4);
  expect(await listed()).toEqual([]);
});

it('tries again until a commit works, and tells the operator once after an hour', async () => {
  const { start, save, execute, tell, tick, later, row } = studio();
  const version = start('Late');
  execute.mockRejectedValue(new Error('no answer'));
  save(version.id, 3);
  await tick();
  await later(30);
  expect(tell).not.toHaveBeenCalled();
  await later(31);
  await later(31);
  expect(tell).toHaveBeenCalledOnce();
  execute.mockResolvedValue({ ok: true, sha: START });
  await later(10);
  expect(row(version.id)).toMatchObject({ gitRev: 1, gitToldAt: null, changedOutsideAt: null });
});

it('names a merged version in the next save of main, and no other version', async () => {
  const { deps, start, save, tick, commit, row } = studio();
  const [merged, undone, other] = ['Merged', 'Undone', 'Other'].map((name) => start(name));
  for (const { id } of [merged!, undone!, other!]) save(id, 3);
  await tick();
  const land = (source: string, gravity: number, rolledBack = false) => {
    const { id } = save(ids.main, gravity);
    deps.db
      .insert(schema.mergePlans)
      .values({
        ...{ id: `merge_${source}`, gameId: ids.game, sourceBranchId: source, targetBranchId: ids.main },
        ...{ baseRev: 0, targetHeadRev: 0, planJson: '{}', status: 'landed', landedTxId: id, createdAt: now },
        rolledBackTxId: rolledBack ? id : null,
      })
      .run();
  };
  land(undone!.id, 5, true);
  land(merged!.id, 6);
  const { app } = await makeApp(deps);
  expect((await publish(app)).status).toBe(201);
  save(ids.main, 7);
  expect((await publish(app)).status).toBe(201);
  const folds = commit.mock.calls.flatMap(([op]) => (op.kind === 'fold_design' ? [op.merged] : []));
  expect(folds).toEqual([[row(merged!.id).gitSha], undefined]);
});

it('keeps versions out of a public repository until the owner lets them in', async () => {
  const { deps, start, save, later, committed, tell } = studio();
  const version = start('Try-out');
  save(version.id, 3);
  deps.db.update(schema.games).set({ repoVisibility: 'public' }).run();
  await later(90);
  expect([committed(), tell.mock.calls]).toEqual([[], []]);
  deps.db.update(schema.games).set({ unreleasedInGit: true }).run();
  await later(0);
  expect(committed()).toEqual([expect.not.objectContaining({ unreleased: true })]);

  deps.db.update(schema.games).set({ repoVisibility: 'private', unreleasedInGit: false }).run();
  save(version.id, 4);
  await later(0);
  expect(committed()[1]).toMatchObject({ unreleased: true });
});

import type { WorkFacts } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { createFirstPlayableNotifier } from '../../src/builds/first-playable-notifications.js';
import { ensureMainBranch } from '../../src/design/store.js';
import { pollWork } from '../../src/jobs/work-poller.js';
import { createPromotions, type GitHubRequest, type GmRun } from '../../src/review-rounds/promotion.js';
import { openPromotions, promotionStatus, readPromotion } from '../../src/review-rounds/promotion-store.js';
import { makeDeps } from '../helpers.js';

// #5211: a new game's finished first build is merged and published to its maker's draft with nobody in between.

const owner = 'u_52110000-0000-4000-8000-000000000001';
const gameId = 'g_52110000-0000-4000-8000-000000000002';
const start = Date.parse('2027-01-02T02:00:00.000Z');
const mergedAt = '2027-01-02T02:10:00.000Z';
const head = 'a'.repeat(40);
const mergeSha = 'c'.repeat(40);

function addBuild(deps: ReturnType<typeof makeDeps>, id: string, gitSha: string, createdAt: string) {
  const main = ensureMainBranch(deps.sqlite, gameId, { id: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV', now: new Date(start) });
  deps.db
    .insert(schema.builds)
    .values({
      ...{ id, gameId, branchId: main.id, gitSha, sdkVersion: '1.0.0', saveSchemaVersion: 1, createdAt },
      ...{ achievementCatalogHash: 'b'.repeat(64), status: 'tested', artifact: 'present', artifactPath: `/${id}` },
    })
    .run();
  deps.db.update(schema.branches).set({ latestBuildId: id }).where(eq(schema.branches.id, main.id)).run();
}

function world() {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      ...{ id: gameId, ownerId: owner, title: 'Forest', slug: 'forest', visibility: 'private' },
      ...{ repoVisibility: 'private', githubOwner: 'example', githubRepo: 'games', githubPath: 'games/forest' },
      createdAt: '2027-01-01T18:00:00.000Z',
    })
    .run();
  const job = (id: string, kind: 'new_game' | 'feature', state: 'done' | 'running', issue: number, plan: object) =>
    deps.db
      .insert(schema.jobs)
      .values({
        ...{ id, gameId, branchId: 'main', creatorId: owner, kind, complexity: 2, state, start: 'now', slot: 'edit' },
        ...{ plan: JSON.stringify(plan), reservation: '{}', hardCapMicroUsd: 0, aiurRepo: 'example/games' },
        ...{ aiurIssueNumber: issue, backend: 'github', createdAt: mergedAt, updatedAt: mergedAt },
        idempotencyKey: kind === 'feature' ? 'planner:j_parent:first' : null,
      })
      .run();
  job('j_parent', 'new_game', 'done', 11, {});
  job('j_first', 'feature', 'running', 12, { _firstPlayable: true });
  addBuild(deps, 'build_starter', 'd'.repeat(40), '2027-01-01T18:00:00.000Z');

  const pull = {
    ...{ number: 112, state: 'open', draft: false, node_id: 'PR', head: { sha: head }, base: { ref: 'main' } },
    ...{ mergeable: true, labels: [] as { name: string }[] },
    ...{ merged_at: null as string | null, merge_commit_sha: null as string | null },
  };
  const state = {
    pull,
    labels: ['agent:ci-wait', 'game:forest'],
    files: ['games/forest/src/game.ts', 'pnpm-lock.yaml'],
    checks: { required: 'success', 'ogm/boundary': 'success' } as Record<string, string | null>,
    refuse: undefined as Error | undefined,
  };
  const merges: unknown[] = [];
  const repairs: string[] = [];
  const github = vi.fn<GitHubRequest>(async (method, path, body) => {
    if (path.includes('/pulls?')) return [{ ...pull }];
    if (path.endsWith('/merge')) {
      if (state.refuse) throw state.refuse;
      merges.push(body);
      Object.assign(pull, { state: 'closed', merged_at: mergedAt, merge_commit_sha: mergeSha });
      return { merged: true };
    }
    if (path.endsWith('/pulls/112')) return { ...pull };
    if (path.includes('/files?')) return state.files.map((filename) => ({ filename }));
    if (path.includes('/compare/')) return { status: 'diverged' };
    if (path.includes(`/commits/${pull.head.sha}/check-runs`))
      return {
        check_runs: Object.entries(state.checks).map(([name, conclusion], id) => ({
          ...{ id, name, conclusion, status: conclusion ? 'completed' : 'in_progress' },
        })),
      };
    if (path.endsWith('/issues/12'))
      return { state: pull.merged_at ? 'closed' : 'open', labels: state.labels.map((name) => ({ name })) };
    if (method === 'POST' && path.endsWith('/issues/12/labels'))
      return void state.labels.push(...(body as { labels: string[] }).labels);
    if (method === 'DELETE') {
      const gone = decodeURIComponent(path.split('/').at(-1)!);
      state.labels = state.labels.filter((name) => name !== gone);
      return null;
    }
    if (method === 'POST' && path.endsWith('/issues'))
      return { number: 900 + repairs.push((body as { body: string }).body) };
    throw new Error(`unexpected ${method} ${path}`);
  });
  const clock = { now: start };
  const gm = vi.fn<GmRun>(async () => {
    addBuild(deps, 'build_first', mergeSha, '2027-01-02T02:20:00.000Z');
    return { code: 0, stdout: '{}' };
  });
  const io = { github, gm, now: () => clock.now, firstBuilds: true as boolean | undefined };
  const run = createPromotions(deps, io);
  const pass = async (times = 1) => {
    for (let index = 0; index < times; index++) {
      clock.now += 61_000;
      await run();
    }
  };
  return { deps, state, merges, repairs, gm, clock, pass, io };
}

it('takes a finished first build to its maker as the game, and no player gets anything', async () => {
  const { deps, merges, gm, pass } = world();
  await pass(3);
  expect(merges).toEqual([{ sha: head, merge_method: 'merge' }]);
  expect(gm.mock.calls.map(([args]) => args)).toEqual([['publish', 'forest', '--sha', mergeSha, '--json']]);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'drafted' });
  expect(deps.db.select().from(schema.releases).all()).toEqual([]);
  expect(openPromotions(deps.db)).toEqual([]);
  // Its review card must not say the game went live.
  expect(promotionStatus(readPromotion(deps.db, gameId, '12'))).toBeUndefined();

  const closed: WorkFacts = {
    ...{ state: 'closed', outcome: 'delivered', held: false, blocked: false, reasons: [], updatedAt: mergedAt },
    pr: { number: 112, merged: true, mergedAt },
  };
  const finish = (jobId: string, state: 'done' | 'failed' | 'cancelled') =>
    void deps.db.update(schema.jobs).set({ state }).where(eq(schema.jobs.id, jobId)).run();
  await pollWork({
    ...{ db: deps.db, runner: { read: async () => closed }, aiurOn: false, log: vi.fn() },
    ...{ markRunning: vi.fn(), markTerminal: finish },
  });
  const deliver = vi.fn().mockResolvedValue(undefined);
  await createFirstPlayableNotifier(deps, deliver)();
  expect(deliver).toHaveBeenCalledWith(
    expect.objectContaining({ userId: owner, title: 'Your game is playable', url: `/play/${gameId}` }),
  );
});

it('merges and publishes nothing until the studio switches it on, nor once it is switched off again', async () => {
  const { deps, state, merges, repairs, gm, clock, pass, io } = world();
  io.firstBuilds = undefined;
  await pass(4);
  expect(merges).toEqual([]);
  expect(readPromotion(deps.db, gameId, '12')).toBeUndefined();
  io.firstBuilds = true;
  state.refuse = new Error('github_review_http_502');
  await pass();
  io.firstBuilds = false;
  clock.now += 2 * 60 * 60_000;
  await pass(4);
  io.firstBuilds = true;
  await pass();
  expect(repairs).toEqual([]); // The hours it was off don't count as stuck.
  state.refuse = undefined;
  await pass();
  expect(merges).toHaveLength(1);
  io.firstBuilds = false;
  await pass(4);
  expect(gm).not.toHaveBeenCalled();
  io.firstBuilds = true;
  await pass(2);
  expect(gm).toHaveBeenCalledTimes(1);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'drafted' });
});

it.each<[string, (state: ReturnType<typeof world>['state'], deps: ReturnType<typeof makeDeps>) => void]>([
  ['a red check', ({ checks }) => (checks.required = 'failure')],
  ['a check still running', ({ checks }) => (checks.extra = null)],
  ['no required check at all', ({ checks }) => delete checks.required],
  ['a change outside its own folder', ({ checks }) => (checks['ogm/boundary'] = 'failure')],
  ["another game's folder", (state) => (state.files = ['games/other/src/game.ts'])],
  ['a draft', ({ pull }) => (pull.draft = true)],
  ['a conflict', ({ pull }) => (pull.mergeable = false)],
  ['a hold on the ticket', ({ labels }) => labels.push('hold:release')],
  ['a hold on the pull request', ({ pull }) => pull.labels.push({ name: 'hold-for-look' })],
  ['a worker still on it', (state) => (state.labels = ['agent:in-progress'])],
  [
    'a worker still on it whose push the fleet labelled',
    (_state, deps) => (deps.registry.workerBusy = async () => true),
  ],
  ['a parked ticket', (state) => (state.labels = ['agent:parked'])],
])('leaves it alone with %s', async (_name, change) => {
  const { deps, state, merges, gm, pass } = world();
  change(state, deps);
  await pass(4);
  expect(merges).toEqual([]);
  expect(gm).not.toHaveBeenCalled();
  expect(readPromotion(deps.db, gameId, '12')).toBeUndefined();
});

it('never merges a head other than the one it checked', async () => {
  const { deps, state, merges, pass } = world();
  state.refuse = new Error('github_review_http_409'); // The branch moved between the check and the merge.
  await pass();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'merging', sha: head });
  state.refuse = undefined;
  state.pull.head = { sha: 'e'.repeat(40) };
  state.checks.required = null;
  await pass(3);
  expect(merges).toEqual([]);
  state.checks.required = 'success';
  await pass();
  expect(merges).toEqual([{ sha: 'e'.repeat(40), merge_method: 'merge' }]);
});

it('leaves a listed game alone: its builds can reach players', async () => {
  const { deps, merges, pass } = world();
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  await pass(3);
  expect(merges).toEqual([]);
});

it('publishes nothing of a game its maker listed after the merge', async () => {
  const { deps, gm, pass } = world();
  await pass();
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  await pass(3);
  expect(gm).not.toHaveBeenCalled();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'failed', error: 'game_is_listed' });
});

it('does not take a publish of an older main that ended after the merge for the game', async () => {
  const { deps, gm, pass } = world();
  await pass();
  addBuild(deps, 'build_old', 'f'.repeat(40), '2027-01-02T02:12:00.000Z');
  await pass();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'publishing' });
  expect(gm).toHaveBeenCalledTimes(1);
  await pass();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'drafted' });
});

it('looks again after the host ran another publish of the game', async () => {
  const { deps, gm, pass } = world();
  gm.mockResolvedValueOnce({ code: 75, stdout: '' });
  await pass(5);
  expect(gm).toHaveBeenCalledTimes(2);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'drafted' });
});

it('takes the repair of a failed publish for the game', async () => {
  const { deps, gm, clock, pass } = world();
  gm.mockResolvedValue({ code: 1, stdout: '' });
  await pass(4);
  clock.now += 20 * 60_000;
  await pass(4);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'failed' });
  addBuild(deps, 'build_repair', mergeSha, '2027-01-02T04:00:00.000Z');
  await pass();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'drafted' });
});

it('uses the build another publisher made after the merge instead of publishing again', async () => {
  const { deps, state, gm, pass } = world();
  Object.assign(state.pull, { state: 'closed', merged_at: mergedAt, merge_commit_sha: mergeSha });
  addBuild(deps, 'build_other', mergeSha, '2027-01-02T02:15:00.000Z');
  await pass(3);
  expect(gm).not.toHaveBeenCalled();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'drafted' });
});

it('is done once the draft is served, while gm still plays it', async () => {
  const { deps, gm, pass } = world();
  gm.mockImplementation(() => {
    addBuild(deps, 'build_first', mergeSha, '2027-01-02T02:20:00.000Z');
    return new Promise(() => undefined);
  });
  await pass(3);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'drafted' });
});

it('tries a failed publish once more, then files one repair ticket and the task says Stopped', async () => {
  const { deps, state, repairs, gm, clock, pass } = world();
  gm.mockResolvedValue({ code: 1, stdout: '' });
  await pass(5);
  expect(gm).toHaveBeenCalledTimes(1);
  clock.now += 20 * 60_000;
  await pass(5);
  expect(gm).toHaveBeenCalledTimes(2);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'failed', failedStep: 'publishing' });
  expect(repairs).toHaveLength(1);
  expect(state.labels).toEqual(['game:forest', 'agent:error']);
});

it('gives up on a merge GitHub keeps refusing, and lands it after its worker pushed again', async () => {
  const { deps, state, merges, repairs, clock, pass } = world();
  state.refuse = new Error('github_review_http_405');
  await pass();
  clock.now += 61 * 60_000;
  await pass(3);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'failed', failedStep: 'merging' });
  expect(repairs).toHaveLength(1);
  state.refuse = undefined;
  state.pull.head = { sha: 'e'.repeat(40) };
  state.labels.push('agent:ci-wait');
  await pass(4);
  expect(state.labels).not.toContain('agent:error');
  expect(merges).toHaveLength(1);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'drafted' });
});

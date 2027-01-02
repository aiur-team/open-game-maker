import type { AiurClient } from '@ogm/aiur-client';
import { withJobDispatchLock } from '@ogm/builder';
import type { WorkRef } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../src/app/app.js';
import { createControlsRoutes } from '../../src/jobs/controls.js';
import { createWorkRoutes } from '../../src/jobs/work-routes.js';
import { asUser, makeDeps } from '../helpers.js';
import { at, receiptFor, setup } from './work-setup.js';

const MERGED_AT = '2026-12-18T11:00:00Z';

// What Play serves: a listed game's published release, or a private game's latest main build (gameMediaBuilds).
// Only the build's time matters to the poller, so its other rows go in with foreign keys off.
function serve(deps: ReturnType<typeof makeDeps>, builtAt: string, via: 'release' | 'branch', publishedAt = builtAt) {
  const build = `b_${builtAt}`;
  deps.sqlite.pragma('foreign_keys = OFF');
  deps.db
    .insert(schema.builds)
    .values({
      id: build,
      gameId: 'g_1',
      branchId: 'main',
      gitSha: 'abc',
      sdkVersion: '1',
      saveSchemaVersion: 1,
      achievementCatalogHash: 'h',
      status: 'tested',
      artifact: 'present',
      artifactPath: '/x',
      createdAt: builtAt,
    })
    .run();
  deps.db
    .insert(schema.branches)
    .values({
      id: 'main',
      name: 'main',
      gitRef: 'main',
      gameId: 'g_1',
      status: 'active',
      createdBy: 'u_1',
      createdAt: at,
    })
    .onConflictDoNothing()
    .run();
  if (via === 'branch') {
    deps.db.update(schema.branches).set({ latestBuildId: build }).where(eq(schema.branches.id, 'main')).run();
  } else {
    deps.db
      .insert(schema.releases)
      .values({
        id: `r_${build}`,
        gameId: 'g_1',
        seq: Date.parse(publishedAt),
        version: '1.0.0',
        buildId: build,
        snapshotId: 's',
        gitTag: `qa-game/${build}`,
        kind: 'publish',
        changelogJson: '{}',
        publishedBy: 'u_1',
        publishedAt,
      })
      .run();
    deps.db
      .update(schema.games)
      .set({ visibility: 'listed', publishedReleaseId: `r_${build}` })
      .where(eq(schema.games.id, 'g_1'))
      .run();
  }
  deps.sqlite.pragma('foreign_keys = ON');
}

// `GET /api/v1/jobs/:id` must follow the worker without aiur: filed → running when it starts → done when it merges.
describe('work poller', () => {
  it('moves a filed job to running when its worker starts and to done once its merge is served', async () => {
    const { deps, set, poll, job } = setup('filed');

    await poll();
    expect(job().state).toBe('filed');

    set(142, { state: 'in_progress', pr: { number: 9, merged: false } });
    await poll();
    expect(job().state).toBe('running');

    set(142, { state: 'closed', outcome: 'delivered', pr: { number: 9, merged: true, mergedAt: MERGED_AT } });
    await poll();
    // Merged is not playable: the job waits for og-publish to serve a build containing the merge (#3432).
    expect(job().state).toBe('running');

    serve(deps, '2026-12-18T11:05:00.000Z', 'release');
    await poll();
    expect(job()).toMatchObject({ state: 'done' });
    // Nothing from aiur will settle a deferred release, so the creator's job slot frees at once.
    expect(job().releasedAt).not.toBeNull();
  });

  // Review #3: a build made before the merge but published after it does not contain the change.
  it('keeps a merged job live while the served build predates the merge, even when published later', async () => {
    const { deps, set, poll, job } = setup('running');
    set(142, { state: 'closed', outcome: 'delivered', pr: { number: 9, merged: true, mergedAt: MERGED_AT } });
    serve(deps, '2026-12-18T10:30:00.000Z', 'release', '2026-12-18T11:10:00.000Z');
    await poll();
    expect(job().state).toBe('running');
  });

  // Review #4: a private game is never published; Play serves its latest main build.
  it('finishes a merged job on a private game once its main build is from after the merge', async () => {
    const { deps, set, poll, job } = setup('running');
    set(142, { state: 'closed', outcome: 'delivered', pr: { number: 9, merged: true, mergedAt: MERGED_AT } });
    serve(deps, '2026-12-18T10:30:00.000Z', 'branch');
    await poll();
    expect(job().state).toBe('running');
    serve(deps, '2026-12-18T11:02:00.000Z', 'branch');
    await poll();
    expect(job().state).toBe('done');
  });

  it('uses the merge time the runner recorded at close when the ticket is no longer read', async () => {
    const { deps, set, poll, job } = setup('running', [142, 143]);
    deps.db
      .insert(schema.workEvents)
      .values({
        repo: 'owner/games',
        issue: 142,
        kind: 'ticket.closed',
        at,
        detail: JSON.stringify({ mergedAt: MERGED_AT }),
      })
      .run();
    set(142, { state: 'closed', outcome: 'delivered' });
    await poll();
    set(143, { state: 'closed', outcome: 'delivered' });
    serve(deps, '2026-12-18T10:59:00.000Z', 'release');
    await poll();
    expect(job().state).toBe('running');
  });

  it('keeps a multi-ticket job running until every ticket closes, and fails it on a failed ticket', async () => {
    const { set, poll, job } = setup('running', [142, 143]);

    set(142, { state: 'closed', outcome: 'delivered' });
    await poll();
    expect(job().state).toBe('running');

    set(143, { state: 'closed', outcome: 'failed' });
    await poll();
    expect(job().state).toBe('failed');
  });

  it('does not mark a job running when its only ticket is cancelled before a worker took it', async () => {
    const { deps, set, poll, job } = setup('filed');
    const states: string[] = [];
    deps.events.on('job.changed', ({ state }) => states.push(state));

    set(142, { state: 'closed', outcome: 'cancelled' });
    await poll();
    expect(job().state).toBe('cancelled');
    expect(states).toEqual(['cancelled']);
  });

  // A job aiur dispatched before the switch keeps aiur's settlement; a progress read must not adopt it.
  it('leaves an aiur-dispatched job to aiur', async () => {
    const { runner, set, poll, job } = setup('filed', [142], 'aiur');
    set(142, { state: 'closed', outcome: 'delivered' });
    await poll();
    expect(runner.read).not.toHaveBeenCalled();
    expect(job()).toMatchObject({ state: 'filed', releasedAt: null });
  });
});

function app(deps: ReturnType<typeof makeDeps>, client: Partial<AiurClient> | null = null) {
  const instance = createApp(deps);
  instance.route('/api/v1/jobs', createWorkRoutes());
  instance.route(
    '/api/v1/jobs',
    createControlsRoutes({
      daemonFor: async () => client as AiurClient | null,
      issues: () => null,
      sleep: async () => undefined,
    }),
  );
  return instance;
}
const post = (instance: ReturnType<typeof createApp>, path: string, body?: unknown) =>
  instance.request(`/api/v1/jobs/j_1/${path}`, {
    method: 'POST',
    headers: { ...asUser('u_1'), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('work runner job controls', () => {
  it('refuses a chat stop request from a tab whose account changed', async () => {
    const { deps, runner, job } = setup('running');
    deps.registry.workRunner = runner;
    const response = await app(deps).request('/api/v1/jobs/j_1/cancel', {
      method: 'POST',
      headers: { ...asUser('u_1'), 'x-ogm-expected-user-id': 'u_other' },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'account_changed' });
    expect(runner.cancel).not.toHaveBeenCalled();
    expect(job().state).toBe('running');
  });

  it('cancels every live ticket through the runner once and releases the reservation', async () => {
    const { deps, runner, job } = setup('running', [142, 143]);
    deps.registry.workRunner = runner;
    const instance = app(deps);

    const first = await post(instance, 'cancel');
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ state: 'cancelled', stage: 'cancelled' });
    expect(runner.cancel.mock.calls.map(([ref]) => ref.issue)).toEqual([142, 143]);
    // One stable key per job, so a retried request after a lost response cancels nothing twice.
    expect(runner.cancel.mock.calls.map(([, , key]) => key)).toEqual(['cancel-j_1', 'cancel-j_1']);
    expect(job().releasedAt).not.toBeNull();

    expect((await post(instance, 'cancel')).status).toBe(200);
    expect(runner.cancel).toHaveBeenCalledTimes(2);
  });
});

describe('work runner cancel edge cases', () => {
  // A New Game child is queued before its job is admitted, so stopping it then must close that ticket too (#3444).
  it('cancels an admitted planner child through the runner and releases its reservation', async () => {
    const { deps, runner, job } = setup('admitted');
    deps.db.update(schema.jobs).set({ idempotencyKey: 'planner:j_parent:starter' }).run();
    deps.registry.workRunner = runner;
    expect((await post(app(deps), 'cancel')).status).toBe(200);
    expect(runner.cancel.mock.calls.map(([ref]) => ref.issue)).toEqual([142]);
    expect(job()).toMatchObject({ state: 'cancelled', releasedAt: expect.any(String) });
  });

  // A cancel GitHub did not confirm must not settle the job; the retry finishes only what is left.
  it('reports an unconfirmed cancel and cancels only the remaining ticket on retry', async () => {
    const { deps, runner, job } = setup('running', [142, 143]);
    const cancelled = runner.cancel.getMockImplementation()!;
    runner.cancel.mockImplementation(async (ref, reason, key) => {
      if (ref.issue === 143 && runner.cancel.mock.calls.length === 2) throw new Error('github down');
      return cancelled(ref, reason, key);
    });
    deps.registry.workRunner = runner;
    const instance = app(deps);

    expect((await post(instance, 'cancel')).status).toBe(503);
    expect(job()).toMatchObject({ state: 'running', releasedAt: null });

    expect((await post(instance, 'cancel')).status).toBe(200);
    expect(runner.cancel.mock.calls.map(([ref]) => ref.issue)).toEqual([142, 143, 143]);
    expect(job()).toMatchObject({ state: 'cancelled' });
    expect(job().releasedAt).not.toBeNull();
  });

  it('keeps a ticket that merged before the cancel arrived, and leaves the job to the poller', async () => {
    const { deps, runner, job, set } = setup('running', [142, 143]);
    set(142, { state: 'closed', outcome: 'delivered', pr: { number: 50, merged: true } });
    runner.cancel.mockImplementationOnce(async (ref: WorkRef, _reason: string, key: string) => ({
      ...receiptFor(ref, key),
      applied: false,
    }));
    deps.registry.workRunner = runner;

    const response = await post(app(deps), 'cancel');
    expect(response.status).toBe(409);
    // The other one was stopped, so not all of it goes into the game.
    expect(await response.json()).toMatchObject({ error: 'job_not_active' });
    const tickets = deps.db.select().from(schema.jobTickets).all();
    expect(tickets.map((t) => [t.issueNumber, t.terminalState])).toEqual([
      [142, null],
      [143, 'cancelled'],
    ]);
    expect(job()).toMatchObject({ state: 'running', releasedAt: null });
  });

  it('sends cancel and message for an aiur-dispatched job to the aiur controls', async () => {
    const { deps, runner } = setup('running', [142], 'aiur');
    deps.registry.workRunner = runner;
    const cancel = vi.fn().mockResolvedValue({ process: { status: 'exited' } });
    const message = vi.fn().mockResolvedValue({ request_id: 'turn-7' });
    expect((await post(app(deps, { cancel, message }), 'cancel')).status).toBe(200);
    expect(cancel).toHaveBeenCalledWith('142');
    expect(runner.cancel).not.toHaveBeenCalled();
  });

  it('answers 503 when the ticket comment cannot be posted', async () => {
    const { deps, runner } = setup('running');
    runner.message.mockRejectedValueOnce(new Error('github down'));
    deps.registry.workRunner = runner;
    const response = await post(app(deps), 'message', { text: 'Bluer', messageId: 'turn-7' });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: 'daemon_unavailable' });
  });

  it('delivers a message as a keyed ticket comment instead of an aiur call', async () => {
    const { deps, runner } = setup('running');
    deps.registry.workRunner = runner;
    const aiurMessage = vi.fn();

    const response = await post(app(deps, { message: aiurMessage }), 'message', { text: 'Bluer', messageId: 'turn-7' });

    expect(response.status).toBe(202);
    expect(runner.message).toHaveBeenCalledWith({ repo: 'owner/games', issue: 142 }, 'Bluer', 'turn-7');
    expect(aiurMessage).not.toHaveBeenCalled();
  });

  it('leaves aiur dispatch untouched when no work runner is configured', async () => {
    const { deps } = setup('running');
    const cancel = vi.fn().mockResolvedValue({ process: { status: 'exited' } });

    expect((await post(app(deps, { cancel }), 'cancel')).status).toBe(200);
    expect(cancel).toHaveBeenCalledWith('142');
  });
});

// Stop right after asking: the ticket is on its way to GitHub. It got its label there and stayed open for good.
it('closes the ticket of a job that was being filed when Stop was pressed', async () => {
  const { deps, runner, job } = setup('filed');
  deps.registry.workRunner = runner;
  const state = (state: 'queued' | 'filed', issue: number | null) =>
    deps.db
      .update(schema.jobs)
      .set({ state, aiurRepo: issue && 'owner/games', aiurIssueNumber: issue })
      .where(eq(schema.jobs.id, 'j_1'))
      .run();
  state('queued', null);
  let filed!: () => void;
  const filing = withJobDispatchLock('j_1', () => new Promise<void>((resolve) => (filed = resolve)));
  const stopped = post(app(deps), 'cancel');
  await new Promise((resolve) => setTimeout(resolve, 20));
  state('filed', 142);
  filed();
  await filing;
  expect((await stopped).status).toBe(200);
  expect(runner.cancel).toHaveBeenCalledOnce();
  expect(job().state).toBe('cancelled');
});

// Filing can break after it began: the ticket is on GitHub, its job still says it is not filed.
describe('stop after filing broke half way', () => {
  function halfFiled(kind: 'feature' | 'new_game' = 'feature', tickets?: number[]) {
    const made = setup('filed', tickets);
    made.deps.registry.workRunner = made.runner;
    made.deps.db.update(schema.jobs).set({ kind, state: 'admitted', aiurRepo: null, aiurIssueNumber: null }).run();
    return made;
  }

  it.each(['feature', 'new_game'] as const)('closes every recorded ticket of a %s job', async (kind) => {
    const { deps, runner, job } = halfFiled(kind, [142, 143]);
    deps.db.update(schema.jobTickets).set({ capSetAt: at }).run();
    expect((await post(app(deps), 'cancel')).status).toBe(200);
    expect(runner.cancel.mock.calls.map(([ref]) => ref.issue)).toEqual([142, 143]);
    expect(job()).toMatchObject({ state: 'cancelled', releasedAt: expect.any(String) });
  });

  it('ends the job when its ticket was already closed on GitHub', async () => {
    const { deps, runner, job } = halfFiled();
    deps.db.update(schema.jobTickets).set({ capSetAt: at }).run();
    runner.cancel.mockImplementationOnce(async (ref: WorkRef, _reason: string, key: string) => ({
      ...receiptFor(ref, key),
      applied: false,
    }));
    expect((await post(app(deps), 'cancel')).status).toBe(200);
    expect(job().state).toBe('cancelled');
  });

  it('closes a New Game planner that was made but never recorded, with its recorded request', async () => {
    const { deps, runner, job } = halfFiled('new_game');
    deps.db.update(schema.jobTickets).set({ key: 'new-game' }).run();
    const findByMarkers = vi.fn(async (_repo: string, _job: string, key: string) =>
      key === 'new-game-plan' ? { number: 143 } : null,
    );
    deps.registry.issueStateWriter = { findByMarkers, setStateLabel: vi.fn() };
    expect((await post(app(deps), 'cancel')).status).toBe(200);
    expect(runner.cancel.mock.calls.map(([ref]) => ref.issue)).toEqual([142, 143]);
    expect(job().state).toBe('cancelled');
  });

  // GitHub made the ticket, but its answer got lost: only the marker in the ticket's text names the job.
  it('closes a ticket that was made but never recorded, and keeps the job while GitHub cannot say', async () => {
    const { deps, runner, job } = halfFiled();
    deps.db.delete(schema.jobTickets).run();
    const findByMarkers = vi.fn().mockRejectedValueOnce(new Error('github down')).mockResolvedValue({ number: 142 });
    deps.registry.issueStateWriter = { findByMarkers, setStateLabel: vi.fn() };
    const instance = app(deps);

    expect((await post(instance, 'cancel')).status).toBe(503);
    expect(job()).toMatchObject({ state: 'admitted', releasedAt: null });

    expect((await post(instance, 'cancel')).status).toBe(200);
    expect(findByMarkers).toHaveBeenLastCalledWith('owner/games', 'j_1', 't0');
    expect(runner.cancel.mock.calls.map(([ref]) => ref)).toEqual([{ repo: 'owner/games', issue: 142 }]);
    expect(job().state).toBe('cancelled');
  });
});

it('settles the test-game planner when the plan completes without publishing a build', async () => {
  const { deps, set, poll, job } = setup('filed', [142, 143]);
  deps.db.update(schema.games).set({ test: true }).where(eq(schema.games.id, 'g_1')).run();
  deps.db
    .update(schema.jobs)
    .set({ kind: 'new_game', slot: 'new_game', aiurIssueNumber: 143 })
    .where(eq(schema.jobs.id, 'j_1'))
    .run();
  deps.db.update(schema.jobTickets).set({ key: 'new-game' }).where(eq(schema.jobTickets.issueNumber, 142)).run();
  deps.db.update(schema.jobTickets).set({ key: 'new-game-plan' }).where(eq(schema.jobTickets.issueNumber, 143)).run();
  set(143, { state: 'in_progress' });
  await poll();
  expect(job().state).toBe('running');
  set(143, { state: 'closed', outcome: 'delivered' });
  await poll();
  expect(job().state).toBe('done');
  expect(job().releasedAt).not.toBeNull();
  expect(
    deps.db.select().from(schema.jobTickets).where(eq(schema.jobTickets.issueNumber, 142)).get()?.terminalState,
  ).toBeNull();
});

// The ticket was queued on GitHub but the API stopped before it recorded that (#3444).
it('still follows and settles a job whose queueing was never recorded', async () => {
  const { deps, set, poll, job } = setup('filed');
  deps.db.delete(schema.workEvents).run();
  set(142, { state: 'closed', outcome: 'delivered' });
  serve(deps, MERGED_AT, 'branch');
  await poll();
  expect(job()).toMatchObject({ state: 'done', releasedAt: expect.any(String) });
});

// #3682: the poller may have noted the merge already, while the job runs on until the game serves it.
it.each([
  ['its ticket closes in a moment', null, { state: 'in_progress' }],
  ['not noted yet', null, { state: 'closed', outcome: 'delivered' }],
  ['noted', 'done', { state: 'closed', outcome: 'delivered' }],
] as const)('says a merged change can no longer be stopped (%s)', async (_when, terminalState, facts) => {
  const { deps, runner, job, set } = setup('running', [142]);
  set(142, { ...facts, pr: { number: 50, merged: true } });
  deps.db.update(schema.jobTickets).set({ terminalState }).run();
  runner.cancel.mockImplementation(async (ref, _reason, key) => ({ ...receiptFor(ref, key), applied: false }));
  deps.registry.workRunner = runner;
  const response = await post(app(deps), 'cancel');
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: 'job_merged' });
  expect(job()).toMatchObject({ state: 'running' });
});

// A failed Stop must not count as one later, when its PR closes for another reason (#3682).
it.each([
  ['forgets', 'Error', null],
  ['remembers', 'HalfStopped', expect.any(String)],
])('%s a stop that failed with %s', async (_what, name, cancelRequestedAt) => {
  const { deps, runner } = setup('running', [142]);
  runner.cancel.mockRejectedValue(Object.assign(new Error('github down'), { name }));
  deps.registry.workRunner = runner;
  expect((await post(app(deps), 'cancel')).status).toBe(503);
  expect(deps.db.select().from(schema.jobTickets).get()).toMatchObject({ terminalState: null, cancelRequestedAt });
});

import type { AiurClient } from '@ogm/aiur-client';
import type { WorkFacts, WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../src/app/app.js';
import { createControlsRoutes } from '../../src/jobs/controls.js';
import { markRunning, markTerminal } from '../../src/jobs/spend-cap.js';
import { pollWork } from '../../src/jobs/work-poller.js';
import { createWorkRoutes } from '../../src/jobs/work-routes.js';
import { asUser, installUsers, makeDeps, seedAccounts } from '../helpers.js';

const at = '2026-12-18T10:00:00.000Z';
const ticket = { key: 't0', skills: [], dependsOn: [], acceptanceCriteria: ['jumps higher'] };

function setup(state: 'filed' | 'running', tickets: number[] = [142]) {
  const deps = makeDeps();
  deps.config.instanceOwnerId = 'u_1';
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'QA game',
      slug: 'qa-game',
      visibility: 'private',
      repoVisibility: 'private',
      githubOwner: 'owner',
      githubRepo: 'games',
      createdAt: at,
    })
    .run();
  deps.db
    .insert(schema.jobs)
    .values({
      id: 'j_1',
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind: 'feature',
      complexity: 1,
      state,
      start: 'now',
      slot: 'edit',
      plan: JSON.stringify({
        title: 'Jump',
        summary: 'Higher',
        scope: { included: [], excluded: [] },
        tickets: [ticket],
      }),
      reservation: '{"amountMicroUsd":1000000,"sizeClass":"small","confidence":"low"}',
      hardCapMicroUsd: 1_000_000,
      aiurRepo: 'owner/games',
      aiurIssueNumber: tickets[0]!,
      createdAt: at,
      updatedAt: at,
    })
    .run();
  deps.db
    .insert(schema.jobTickets)
    .values(
      tickets.map((issue, i) => ({ jobId: 'j_1', key: `t${i}`, issueNumber: issue, repo: 'owner/games', sig: 's' })),
    )
    .run();
  const user = {
    kind: 'user',
    userId: 'u_1',
    platformRole: 'none',
    capability: 'creator',
    email: 'o@example.test',
  } as const;
  installUsers(deps, [user]);
  seedAccounts(deps, [user]);

  const facts = new Map<number, WorkFacts>();
  const set = (issue: number, value: Partial<WorkFacts>) =>
    facts.set(issue, { state: 'open', held: false, blocked: false, reasons: [], updatedAt: at, ...value });
  const receipt = (ref: WorkRef, key: string) => ({ ref, key, generation: 1, applied: true, at });
  for (const issue of tickets) set(issue, {});
  const runner = {
    read: vi.fn(async (ref: WorkRef) => facts.get(ref.issue)!),
    cancel: vi.fn(async (ref: WorkRef, _reason: string, key: string) => {
      set(ref.issue, { state: 'closed', outcome: 'cancelled' });
      return receipt(ref, key);
    }),
    message: vi.fn(async (ref: WorkRef, _text: string, key: string) => receipt(ref, key)),
    start: vi.fn(),
    file: vi.fn(),
  } satisfies WorkRunner;
  const lifecycle = {
    db: deps.db,
    sqlite: deps.sqlite,
    events: deps.events,
    defaults: {
      dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
      defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
      resetZone: deps.config.resetZoneDefault,
    },
  };
  const poll = () =>
    pollWork({
      db: deps.db,
      runner,
      markRunning: (jobId) => void markRunning(lifecycle, jobId),
      markTerminal: (jobId, terminal) => void markTerminal(lifecycle, jobId, terminal),
      log: () => undefined,
    });
  const job = () => deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()!;
  return { deps, runner, set, poll, job };
}

// `GET /api/v1/jobs/:id` must follow the worker without aiur: filed → running when it starts → done when it merges.
describe('work poller', () => {
  it('moves a filed job to running when its worker starts and to done when its PR merges', async () => {
    const { set, poll, job } = setup('filed');

    await poll();
    expect(job().state).toBe('filed');

    set(142, { state: 'in_progress', pr: { number: 9, merged: false } });
    await poll();
    expect(job().state).toBe('running');

    set(142, { state: 'closed', outcome: 'delivered', pr: { number: 9, merged: true } });
    await poll();
    expect(job()).toMatchObject({ state: 'done' });
    // Nothing from aiur will settle a deferred release, so the creator's job slot frees at once.
    expect(job().releasedAt).not.toBeNull();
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
});

describe('work runner job controls', () => {
  function app(deps: ReturnType<typeof makeDeps>, client: Partial<AiurClient> = {}) {
    const instance = createApp(deps);
    instance.route('/api/v1/jobs', createWorkRoutes());
    instance.route(
      '/api/v1/jobs',
      createControlsRoutes({
        daemonFor: async () => client as AiurClient,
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

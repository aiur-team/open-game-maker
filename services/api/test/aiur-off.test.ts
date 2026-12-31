import type { AiurClient } from '@ogm/aiur-client';
import { startFeedConsumers, type FeedFleet } from '@ogm/builder';
import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { aiurEndpoint, aiurFleet, startAiurLoops } from '../src/app/aiur-loops.js';
import { createApp } from '../src/app/app.js';
import buildOrder, { prefix as buildOrderPrefix } from '../src/build-order/routes.js';
import { insertChatRow } from '../src/build-chat/store.js';
import { providerReadings } from '../src/energy/providers.js';
import { hostProviderReadings } from '../src/energy/usage-watch.js';
import { executorNotifyTick } from '../src/executor-thread/notify-loop.js';
import { HttpError } from '../src/app/errors.js';
import { recordReconcileHeartbeat } from '../src/review-rounds/heartbeat.js';
import type { ChatJobDirectory } from '../src/app/registry.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

// aiur's daemons are stopped until its V1 swaps in (#3427). With OGM_AIUR_ENABLED=false the API must not call them:
// every call was a logged error (176k review syncs, 51k decision waits in one log window) and Kevin's pages got 5xx.
const ids = {
  owner: 'u_34270000-0000-4000-8000-000000000001',
  other: 'u_34270000-0000-4000-8000-000000000002',
  game: 'g_34270000-0000-4000-8000-000000000001',
  job: 'j_34270000-0000-4000-8000-000000000001',
};
const AT = '2026-12-18T00:00:00.000Z';

// Any call into aiur fails the test: off means not one request reaches a daemon.
const unreachable = new Proxy({} as AiurClient, {
  get: (_target, name) => () => {
    throw new Error(`aiur called: ${String(name)}`);
  },
});

// `on` leaves the switch unset, as every deps built before #3427 did.
function offDeps(enabled: false | 'on' = false) {
  const deps = makeDeps();
  if (enabled === false) deps.config.aiurEnabled = false;
  deps.config.instanceOwnerId = ids.owner;
  installUsers(deps, [
    { kind: 'user', userId: ids.owner, platformRole: 'none', capability: 'creator', email: 'o@example.test' },
    { kind: 'user', userId: ids.other, platformRole: 'none', capability: 'creator', email: 'c@example.test' },
  ]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.owner,
      title: 'Blobs',
      slug: 'blobs',
      githubOwner: 'fixture',
      githubRepo: 'blobs',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: AT,
    })
    .run();
  deps.registry.coreAiurClient = unreachable;
  deps.registry.coreAiurClients = [{ id: 'core', client: unreachable }];
  deps.aiurClientForGame = vi.fn(async () => unreachable);
  return deps;
}

const json = (as: string, method: string, body: unknown) => ({
  method,
  headers: { ...asUser(as), 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('aiur switched off: aiur-only reads answer an explicit off state, never a 5xx', () => {
  it('core Commands inbox is empty and marked off, still only for the instance owner', async () => {
    const { app } = await makeApp(offDeps());
    expect((await app.request('/api/v1/me/core-commands', { headers: asUser(ids.other) })).status).toBe(403);
    const page = await app.request('/api/v1/me/core-commands', { headers: asUser(ids.owner) });
    expect(page.status).toBe(200);
    expect(await page.json()).toEqual({ commands: [], targets: [], targetsUnavailable: false, source: 'off' });
  });

  // #3431: the thread is the app's own while aiur is off (executor-thread-ogm.test.ts); still only for the owner.
  it('the Executor thread is the app-owned one, still refused to other creators', async () => {
    const { app } = await makeApp(offDeps());
    expect((await app.request('/api/v1/me/executor/thread', { headers: asUser(ids.other) })).status).toBe(403);
    const thread = await app.request('/api/v1/me/executor/thread', { headers: asUser(ids.owner) });
    expect([thread.status, await thread.json()]).toMatchObject([200, { source: 'ogm', can_send: true }]);
    const messages = await app.request('/api/v1/me/executor/thread/messages', { headers: asUser(ids.owner) });
    expect([messages.status, await messages.json()]).toEqual([
      200,
      { messages: [], next_after: 0, queued: [], waiting: [] },
    ]);
  });

  it('the NEW TICKETS default reads as off with the saved value kept', async () => {
    const { app } = await makeApp(offDeps());
    const view = await app.request('/api/v1/energy/agent-defaults', { headers: asUser(ids.owner) });
    expect([view.status, await view.json()]).toEqual([200, { value: null, options: null, source: 'off' }]);
  });

  it('a game with tickets has an empty build order while aiur is off', async () => {
    const deps = offDeps();
    const tracker = vi.fn(async () => ({
      stale: false,
      tickets: [
        {
          ticket: '12',
          title: 'Bigger blobs',
          labels: ['game:blobs', 'agent:todo'],
          closedAt: null,
          updatedAt: AT,
          outcome: '',
          url: 'https://github.com/fixture/blobs/issues/12',
        },
      ],
    }));
    deps.registry.trackerTickets = tracker;
    const app = createApp(deps).route(buildOrderPrefix, buildOrder);
    const url = `/api/v1/games/${ids.game}/build-order`;
    expect((await app.request(url, { headers: asUser(ids.other) })).status).toBe(404);
    const response = await app.request(url, { headers: asUser(ids.owner) });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ features: [], source: 'off' });
    const detail = await app.request(`${url}/blobs`, { headers: asUser(ids.owner) });
    expect([detail.status, await detail.json()]).toEqual([404, { error: 'build_order_not_found' }]);
    expect(tracker).not.toHaveBeenCalled();
    expect(deps.aiurClientForGame).not.toHaveBeenCalled();
  });

  // The workers list mixes the tracker (GitHub) half with the aiur half: the aiur half is absent, not an outage.
  it("a game's workers keep the tracker half and mark the aiur half off", async () => {
    const deps = offDeps();
    deps.registry.trackerTickets = async () => ({
      stale: false,
      tickets: [
        {
          ticket: '12',
          title: 'Bigger blobs',
          labels: ['game:blobs', 'agent:human-review'],
          closedAt: null,
          updatedAt: AT,
          outcome: '',
          url: 'https://github.com/fixture/blobs/issues/12',
        },
      ],
    });
    const { app } = await makeApp(deps);
    const response = await app.request(`/api/v1/games/${ids.game}/workers`, { headers: asUser(ids.owner) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      workers: [expect.objectContaining({ ticket: '12', state: 'human-review' })],
      daemonUnavailable: false,
      aiur: 'off',
    });
    expect(deps.aiurClientForGame).not.toHaveBeenCalled();
  });

  it("a game's Commands read no daemon and report nothing unavailable", async () => {
    const deps = offDeps();
    const { app } = await makeApp(deps);
    const response = await app.request(`/api/v1/games/${ids.game}/commands`, { headers: asUser(ids.owner) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ commands: [] });
    expect(deps.aiurClientForGame).not.toHaveBeenCalled();
    expect(deps.lines.filter(({ event }) => event === 'game_commands_unavailable')).toEqual([]);
  });
});

// The Tasks panel shows an incomplete list as a failure: "Could not load tasks" (#3790).
describe('the Tasks list says that it is incomplete only when a read failed', () => {
  const plan = {
    title: 'Bigger blobs',
    summary: 'Bigger blobs',
    scope: { included: ['blobs'], excluded: [] },
    targetControls: [],
    tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['loads'] }],
  };
  const addJob = (deps: ReturnType<typeof makeDeps>, stored: string) =>
    deps.db
      .insert(schema.jobs)
      .values({
        id: ids.job,
        gameId: ids.game,
        branchId: 'main',
        creatorId: ids.owner,
        kind: 'feature',
        complexity: 2,
        state: 'running',
        start: 'now',
        slot: 'edit',
        aiurIssueNumber: 12,
        plan: stored,
        reservation: JSON.stringify({ amountMicroUsd: 1, sizeClass: 'small', confidence: 'high' }),
        hardCapMicroUsd: 1,
        usageMicroUsd: 0,
        idempotencyKey: 'key-job',
        createdAt: AT,
        updatedAt: AT,
      })
      .run();
  const tasks = async (deps: ReturnType<typeof makeDeps>) => {
    const { app } = await makeApp(deps);
    const page = await app.request('/api/v1/me/tasks', { headers: asUser(ids.owner) });
    return [page.status, await page.json()];
  };

  it('is complete while aiur is off, also with a question that aiur asked before', async () => {
    const deps = offDeps();
    addJob(deps, JSON.stringify(plan));
    insertChatRow(deps.sqlite, {
      jobId: ids.job,
      at: AT,
      actor: 'agent',
      kind: 'command',
      command: {
        command_id: 'c_1',
        decision_id: 'd_1',
        version: 1,
        choice_kind: 'media',
        text_only: true,
        question: 'Which blob?',
        options: [
          { id: 'a', label: 'Round' },
          { id: 'b', label: 'Square' },
        ],
        status: 'open',
      },
    });
    const { app } = await makeApp(deps);
    const stored = await app.request('/api/v1/me/commands', { headers: asUser(ids.owner) });
    expect(await stored.json()).toMatchObject({ commands: [{ decision_id: 'd_1' }] });
    expect(await tasks(deps)).toEqual([200, { tasks: [], incomplete: false }]);
    expect(deps.aiurClientForGame).not.toHaveBeenCalled();
  });

  it.each([
    ['off', false],
    ['on', 'on'],
  ] as const)('is incomplete when a game cannot be read while aiur is %s', async (_name, enabled) => {
    const deps = offDeps(enabled);
    const quiet = { decisions: async () => [] } as unknown as AiurClient;
    deps.registry.coreAiurClients = [{ id: 'core', client: quiet, repo: { owner: 'fixture', name: 'core' } }];
    deps.registry.trackerTickets = async () => ({ stale: false, tickets: [] });
    deps.aiurClientForGame = async () => quiet;
    expect(await tasks(deps)).toEqual([200, { tasks: [], incomplete: false }]);
    addJob(deps, 'not a plan');
    expect(await tasks(deps)).toEqual([200, { tasks: [], incomplete: true }]);
  });
});

// The 2026-12-18 log's workers and completed-tickets 500s were the GitHub tracker throwing, not aiur.
describe('a failed tracker read answers stale instead of failing the page', () => {
  it('workers list no worker and say stale; completed tickets say stale', async () => {
    const deps = offDeps();
    deps.registry.trackerTickets = async () => {
      throw new Error('Ticket tracker temporarily unavailable');
    };
    const { app } = await makeApp(deps);
    const workers = await app.request(`/api/v1/games/${ids.game}/workers`, { headers: asUser(ids.owner) });
    expect(workers.status).toBe(200);
    expect(await workers.json()).toMatchObject({ workers: [], trackerStale: true });
    const completed = await app.request(`/api/v1/games/${ids.game}/tickets/completed`, { headers: asUser(ids.owner) });
    expect([completed.status, await completed.json()]).toEqual([200, { tickets: [], stale: true }]);
  });
});

describe('aiur switched off: aiur-only writes answer 409 aiur_off', () => {
  it.each([
    ['POST', '/api/v1/core/commands/d_1/answer', { option_id: 'a', version: 1 }],
    ['PUT', '/api/v1/energy/agent-defaults', { backend: 'claude', model: null, effort: null }],
  ])('%s %s', async (method, path, body) => {
    const { app } = await makeApp(offDeps());
    const response = await app.request(path, json(ids.owner, method, body));
    expect([response.status, await response.json()]).toEqual([409, { error: 'aiur_off' }]);
  });
});

describe('aiur switched off: no aiur poller starts', () => {
  afterEach(() => vi.useRealTimers());

  // Build chat's progress poller and the job Command poller both read the active jobs on every tick.
  it.each([
    ['build chat progress poller', { chatPollMs: 10 }],
    ['job Command poller', { commandPollMs: 10 }],
  ])('%s', async (_name, period) => {
    vi.useFakeTimers();
    const ticks = async (enabled: false | 'on') => {
      const deps = offDeps(enabled);
      Object.assign(deps.config, period);
      const active = vi.fn(async () => []);
      deps.registry.chatJobs = { active } as unknown as ChatJobDirectory;
      deps.registry.aiurClientFor = async () => unreachable;
      await makeApp(deps);
      await vi.advanceTimersByTimeAsync(50);
      return active.mock.calls.length;
    };
    expect(await ticks(false)).toBe(0);
    expect(await ticks('on')).toBeGreaterThan(0);
  });

  it('starts none of the main-process loops and reads every daemon as absent', async () => {
    const start = vi.fn(() => ({ stop: () => undefined }));
    expect(startAiurLoops(false, { feed: start, decisionWaits: start, executorNotify: start })).toEqual({});
    expect(start).not.toHaveBeenCalled();
    expect(Object.keys(startAiurLoops(true, { feed: start, decisionWaits: start }))).toEqual(['feed', 'decisionWaits']);

    const live = {
      daemonFor: vi.fn(async () => ({ client: unreachable })),
      listDaemons: vi.fn(async () => [{ slug: 'blobs', status: 'running' }]),
      refreshManagedHooks: vi.fn(async () => undefined),
    };
    const off = aiurFleet(false, live);
    expect([await off.daemonFor(), await off.listDaemons(), await off.refreshManagedHooks()]).toEqual([
      null,
      [],
      undefined,
    ]);
    expect(live.daemonFor).not.toHaveBeenCalled();
    expect(aiurFleet(true, live)).toBe(live);
  });
});

// The Energy meter fetches aiur directly (capacity, then a per-provider usage fallback), outside any client mock. The
// NUC's env file still carries AIUR_API_URL and AIUR_API_TOKEN, so off must drop them before the reader sees them.
describe('aiur switched off: the Energy reader sends nothing to aiur', () => {
  const legacy = ['http://127.0.0.1:4010', 'legacy-token'] as const;

  it('ignores the legacy daemon env and makes no aiur request, on the first read or a fresh one', async () => {
    expect(aiurEndpoint(false, ...legacy)).toBeNull();
    const fetcher = vi.fn(async () => Response.json({}));
    const readings = providerReadings({
      aiur: aiurEndpoint(false, ...legacy),
      elevenLabsKey: () => null,
      falLedger: '/nonexistent/fal-ledger.json',
      falCapUsd: 5,
      fetcher,
    });
    const now = new Date(AT);
    const first = await readings.read(now);
    await readings.read(now, { fresh: true });
    await readings.capacity?.(now);
    expect(fetcher).not.toHaveBeenCalled();
    // Codex and Claude read unknown instead of failing: no replacement reading exists yet.
    expect(first.filter(({ basis }) => basis === 'unknown').map(({ provider }) => provider)).toEqual(
      expect.arrayContaining(['codex', 'claude']),
    );
  });

  // main.ts builds the meter through hostProviderReadings; with no usage-watch reading it falls back to the aiur path.
  it('makes no aiur request through the host reader when the usage watch has no reading', async () => {
    const fetcher = vi.fn(async () => Response.json({}));
    const readings = hostProviderReadings({
      aiur: aiurEndpoint(false, ...legacy),
      voiceEnvFile: '/nonexistent/voice.env',
      openRouterEnvFile: '/nonexistent/openrouter.env',
      falLedger: '/nonexistent/fal-ledger.json',
      usageWatch: '/nonexistent/usage-watch.state.json',
      fetcher,
    });
    const now = new Date(AT);
    await readings.read(now);
    await readings.read(now, { fresh: true });
    await readings.capacity?.(now);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('still reads aiur when on, so the switch is what stops it', async () => {
    const fetcher = vi.fn(async () => Response.json({}));
    await providerReadings({
      aiur: aiurEndpoint(true, ...legacy),
      elevenLabsKey: () => null,
      falLedger: '/nonexistent/fal-ledger.json',
      falCapUsd: 5,
      fetcher,
    }).read(new Date(AT));
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual(
      expect.arrayContaining([`${legacy[0]}/api/v1/capacity`]),
    );
  });
});

// Even if a loop were wired outside startAiurLoops, the off fleet and the absent core client leave it nothing to call.
describe('aiur switched off: a loop that runs anyway reaches no daemon', () => {
  const liveFleet = () => ({
    daemonFor: vi.fn(async () => ({ client: unreachable })),
    listDaemons: vi.fn(async () => [{ slug: 'blobs', status: 'running', unit: 'ogm-aiur@blobs.service' }]),
    refreshManagedHooks: vi.fn(async () => undefined),
  });

  it('feed consumers and the builder pollers (reconcile, progress, issue, decisions) find no daemon', async () => {
    const live = liveFleet();
    const lines: Record<string, unknown>[] = [];
    const feed = startFeedConsumers({
      fleet: aiurFleet(false, live) as unknown as FeedFleet,
      db: makeDeps().db,
      activeJobs: () => [],
      apply: { record: vi.fn(), issue: vi.fn(), progress: vi.fn() },
      log: (line) => lines.push(line),
      intervals: { reconcileMs: 60_000, progressMs: 60_000, issueMs: 60_000, decisionsMs: 60_000 },
    });
    await feed.tick();
    await feed.stop();
    expect(live.daemonFor).not.toHaveBeenCalled();
    expect(live.listDaemons).not.toHaveBeenCalled();
    expect(lines).toEqual([]);
  });

  it('the Executor notify pass reads nothing without a core client', async () => {
    const deps = offDeps();
    deps.registry.coreAiurClient = null;
    const deliver = vi.fn(async () => undefined);
    executorNotifyTick(deps, deliver)();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(deliver).not.toHaveBeenCalled();
    expect(deps.lines.filter(({ event }) => event === 'executor_notify_error')).toEqual([]);
  });
});

describe('aiur switched off: health and stored Commands', () => {
  // The review reconciler runs inside the decision-wait loop, which off never starts: its startup heartbeat ages, and
  // /healthz and the ops watchdog would report a stalled reconciler on a healthy instance.
  it('/healthz keeps review_rounds ok though the heartbeat is old', async () => {
    const read = async (enabled: false | 'on') => {
      const deps = offDeps(enabled);
      recordReconcileHeartbeat(deps.db, Date.now() - 60 * 60_000);
      const { app } = await makeApp(deps);
      return (await (await app.request('/healthz')).json()).details.review_rounds.ok;
    };
    expect(await read(false)).toBe(true);
    expect(await read('on')).toBe(false);
  });

  it("a game's stored Commands page says off, and answering one is refused as aiur_off", async () => {
    const deps = offDeps();
    // What the off fleet does: no game has a reachable daemon.
    deps.aiurClientForGame = vi.fn(async () => {
      throw new HttpError(503, 'daemon_credentials_unavailable');
    });
    const { app } = await makeApp(deps);
    const page = await app.request(`/api/v1/games/${ids.game}/commands`, { headers: asUser(ids.owner) });
    expect(await page.json()).toMatchObject({ source: 'off' });
    const answer = await app.request(
      `/api/v1/games/${ids.game}/commands/d_1/answer`,
      json(ids.owner, 'POST', { option_id: 'a', version: 1 }),
    );
    expect([answer.status, await answer.json()]).toEqual([409, { error: 'aiur_off' }]);
  });
});

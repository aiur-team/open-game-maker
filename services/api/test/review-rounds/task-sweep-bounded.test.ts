import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';
import { postRound } from '../../src/review-rounds/store.js';
import { reconcileTaskRetirements } from '../../src/review-rounds/task-retirement.js';
import { makeDeps } from '../helpers.js';
import type { AiurClient } from '@ogm/aiur-client';

const at = '2026-12-16T12:00:00Z';
const gameId = (n: number) => `g_${String(n).padStart(8, '0')}-0000-4000-8000-000000000001`;
const issue = (ticket: string, closedAt: string | null) => ({
  ticket,
  title: 'Ticket',
  labels: [],
  closedAt,
  updatedAt: at,
  outcome: 'Closed',
  url: 'https://example.test/issue',
});

function game(deps: ReturnType<typeof makeDeps>, n: number, repo: string) {
  const id = gameId(n);
  deps.db
    .insert(schema.games)
    .values({
      id,
      title: `Game ${n}`,
      slug: `game-${n}`,
      ownerId: 'u_1',
      githubOwner: 'fixture',
      githubRepo: repo,
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: at,
    })
    .run();
  return id;
}

function round(deps: ReturnType<typeof makeDeps>, gameId: string, n: number, suffix = '') {
  postRound(deps.db, {
    id: `round-${gameId}-${n}${suffix}`,
    gameId,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: n,
    ticket: String(n),
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: at,
  });
}

it('bounds and rotates exact issue lookups per repository without scanning closed history', async () => {
  const deps = makeDeps();
  const first = game(deps, 1, 'shared');
  const second = game(deps, 2, 'shared');
  for (let n = 1; n <= 23; n++) round(deps, first, n);
  round(deps, first, 99);
  round(deps, second, 1, '-same-ticket');
  const snapshots = vi.fn(async (_repo: { owner: string; name: string }, state: 'open' | 'closed') => ({
    stale: false,
    tickets: state === 'open' ? [issue('99', null)] : [],
  }));
  const details = vi.fn(async (_repo: { owner: string; name: string }, ticket: string) => issue(ticket, at));
  deps.registry.trackerTickets = snapshots;
  deps.registry.trackerTicket = details;
  for (let pass = 0; pass < 3; pass++) {
    const before = details.mock.calls.length;
    await reconcileTaskRetirements(deps);
    expect(details.mock.calls.length - before).toBeLessThanOrEqual(10);
  }
  expect(snapshots.mock.calls.every(([, state]) => state === 'open')).toBe(true);
  expect(details.mock.calls.map(([, ticket]) => ticket).sort((a, b) => Number(a) - Number(b))).toEqual(
    Array.from({ length: 23 }, (_, index) => String(index + 1)),
  );
  const retired = deps.db.select().from(schema.reviewTaskRetirements).all();
  expect(retired).toHaveLength(24);
  expect(retired.filter((item) => item.ticket === '1')).toHaveLength(2);
  expect(retired.some((item) => item.ticket === '99')).toBe(false);
  await reconcileTaskRetirements(deps);
  expect(details).toHaveBeenCalledTimes(23);
});

it('does not let several games sharing a stalled repository block a healthy repository', async () => {
  const deps = makeDeps();
  for (let n = 1; n <= 4; n++) round(deps, game(deps, n, 'slow'), n);
  const healthy = game(deps, 5, 'healthy');
  round(deps, healthy, 5);
  let release!: (value: { stale: boolean; tickets: ReturnType<typeof issue>[] }) => void;
  const stalled = new Promise<{ stale: boolean; tickets: ReturnType<typeof issue>[] }>((resolve) => {
    release = resolve;
  });
  deps.registry.trackerTickets = async (repo) => (repo.name === 'slow' ? stalled : { stale: false, tickets: [] });
  const details = vi.fn(async (_repo: { owner: string; name: string }, ticket: string) => issue(ticket, at));
  deps.registry.trackerTicket = details;
  const running = reconcileTaskRetirements(deps);
  try {
    await vi.waitFor(
      () =>
        expect(details).toHaveBeenCalledWith(
          { owner: 'fixture', name: 'healthy' },
          '5',
          expect.objectContaining({ includeClosed: true }),
        ),
      { timeout: 1000 },
    );
    expect(deps.db.select().from(schema.reviewTaskRetirements).all()).toEqual(
      expect.arrayContaining([expect.objectContaining({ gameId: healthy, ticket: '5' })]),
    );
  } finally {
    release({ stale: false, tickets: [] });
    await running;
  }
});

it('finishes a sweep even when a tracker never responds', async () => {
  const deps = makeDeps();
  round(deps, game(deps, 1, 'slow'), 1);
  let release!: (value: { stale: boolean; tickets: ReturnType<typeof issue>[] }) => void;
  const stalled = new Promise<{ stale: boolean; tickets: ReturnType<typeof issue>[] }>((resolve) => {
    release = resolve;
  });
  const snapshots = vi.fn(() => stalled);
  deps.registry.trackerTickets = snapshots;
  deps.registry.trackerTicket = async (_repo, ticket) => issue(ticket, at);
  vi.useFakeTimers();
  let complete = false;
  const running = reconcileTaskRetirements(deps).then(() => {
    complete = true;
  });
  try {
    await vi.waitFor(() => expect(snapshots).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(complete).toBe(true);
    expect(deps.db.select().from(schema.reviewTaskRetirements).all()).toHaveLength(0);
  } finally {
    release({ stale: true, tickets: [] });
    await running;
    vi.useRealTimers();
  }
});

it('restores a finished round when a replacement linked Command is open', async () => {
  const deps = makeDeps();
  const id = game(deps, 1, 'shared');
  round(deps, id, 1);
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'game-1',
      repo: 'fixture/shared',
      checkoutPath: '/tmp/fixture',
      unit: 'fixture',
      envFile: '/tmp/fixture.env',
      port: 20001,
      status: 'running',
      createdAt: at,
    })
    .run();
  for (const [index, commandId] of ['dec_0000000000000001', 'dec_0000000000000002'].entries()) {
    deps.db
      .insert(schema.reviewTaskLinks)
      .values({
        id: `link-${index}`,
        gameId: id,
        kind: 'round',
        itemId: `round-${id}-1`,
        repo: 'fixture/shared',
        ticket: '1',
        daemon: 'game-1',
        commandId,
        commandVersion: 1,
        linkedAt: at,
      })
      .run();
  }
  deps.db
    .insert(schema.reviewTaskRetirements)
    .values({
      id: 'finished',
      gameId: id,
      kind: 'round',
      itemId: `round-${id}-1`,
      repo: 'fixture/shared',
      ticket: '1',
      reason: 'command_finished',
      retiredAt: at,
    })
    .run();
  deps.registry.trackerTickets = async () => ({ stale: false, tickets: [issue('1', null)] });
  deps.registry.trackerTicket = async () => issue('1', null);
  deps.aiurClientForGame = async () =>
    ({
      decision: async (decisionId: string) => ({
        decision_id: decisionId,
        ticket: { identifier: '1' },
        decision_status: decisionId.endsWith('2') ? 'open' : 'moot',
        answer: null,
        active_answer: null,
      }),
    }) as unknown as AiurClient;
  await reconcileTaskRetirements(deps);
  expect(deps.db.select().from(schema.reviewTaskRetirements).get()).toMatchObject({
    id: 'finished',
    reason: 'command_finished',
    restoredAt: expect.any(String),
  });
});

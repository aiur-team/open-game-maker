import { execFileSync } from 'node:child_process';
import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import previewRoutes from '../../src/previews/routes.js';
import { createPreview } from '../../src/previews/store.js';
import roundRoutes from '../../src/review-rounds/routes.js';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { answerRound, postRound } from '../../src/review-rounds/store.js';
import {
  reconcileTaskRetirements,
  startTaskRetirementSweep,
  ticketOpenForDelivery,
  ticketOpenForReminder,
} from '../../src/review-rounds/task-retirement.js';
import { asUser } from '../helpers.js';
import { builtFiles, ids, REPO, SHA, world } from '../builds/fixtures.js';

it('retires closed-ticket rounds and previews without erasing history or messaging workers', async () => {
  const { deps, app } = world();
  const [githubOwner, githubRepo] = REPO.split('/');
  deps.db.update(schema.games).set({ githubOwner, githubRepo }).where(eq(schema.games.id, ids.game)).run();
  deps.config.instanceOwnerId = ids.user;
  deps.registry.reviewHold = async () => false;
  app.route('/api/v1', roundRoutes);
  app.route('/api/v1', previewRoutes);
  const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', builtFiles(), '.']);
  const preview = await createPreview(deps, ids.game, '13', SHA, archive);
  postRound(deps.db, {
    id: 'closed-round',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: SHA,
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  });
  const ticket = (number: string) => ({
    ticket: number,
    title: 'Ticket',
    labels: ['game:castle-game'],
    closedAt: '2026-01-01T01:00:00Z',
    updatedAt: '2026-01-01T01:00:00Z',
    outcome: 'Completed',
    url: 'https://example.test/issue',
  });
  let stale = false;
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale,
    tickets: state === 'closed' ? [ticket('12'), ticket('13')] : [],
  });
  deps.registry.trackerTicket = async (_repo, id) => ticket(id);
  const listRounds = (query = '') =>
    app.request(`/api/v1/games/${ids.game}/review-rounds${query}`, { headers: asUser(ids.user) });
  const listPreviews = () => app.request(`/api/v1/games/${ids.game}/previews`, { headers: asUser(ids.user) });
  expect(await (await listRounds('?includeGameplay=1')).json()).toMatchObject({ rounds: [{ id: 'closed-round' }] });
  expect(await (await listPreviews()).json()).toMatchObject({ previews: [{ buildId: preview.buildId }] });
  stale = true;
  await reconcileTaskRetirements(deps);
  expect(await (await listRounds()).json()).toMatchObject({ rounds: [{ id: 'closed-round' }] });
  stale = false;
  await reconcileTaskRetirements(deps);
  expect(await (await listRounds('?includeGameplay=1')).json()).toMatchObject({ rounds: [] });
  expect(await (await listPreviews()).json()).toMatchObject({ previews: [] });
  expect(await (await listRounds('?historyTicket=12')).json()).toMatchObject({ rounds: [{ id: 'closed-round' }] });
  expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(1);
  expect(deps.db.select().from(schema.reviewDismissals).all()).toHaveLength(0);
  expect(deps.db.select().from(schema.previewDismissals).all()).toHaveLength(0);

  deps.db
    .insert(schema.reviewDismissals)
    .values({ roundId: 'closed-round', dismissedAt: '2026-01-01T00:00:00Z' })
    .run();
  const message = vi.fn().mockResolvedValue({});
  const issues = {
    held: vi.fn(),
    legacyStarted: vi.fn(),
    integrated: vi.fn(),
    setFidelity: vi.fn(),
    close: vi.fn(),
    cancel: vi.fn(),
  };
  const sync = createReviewSync({
    db: deps.db,
    issues,
    log: () => {},
    now: () => Date.parse('2026-01-02T00:00:00Z'),
    clientForGame: async () => ({ message, decisions: async () => [] }) as unknown as AiurClient,
    mayDeliver: (source, ticketId) => ticketOpenForDelivery(deps, source, ticketId),
  });
  await sync();
  expect(message).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.reviewDismissals).get()?.deliveredAt).toBeNull();
});

it('does not retire a historical round using a rebound repository’s matching ticket number', async () => {
  const { deps } = world();
  const [githubOwner, githubRepo] = REPO.split('/');
  deps.db
    .update(schema.games)
    .set({ githubOwner: 'old', githubRepo: 'repo' })
    .where(eq(schema.games.id, ids.game))
    .run();
  postRound(deps.db, {
    id: 'old-repo-round',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: SHA,
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  });
  deps.db.update(schema.games).set({ githubOwner, githubRepo }).where(eq(schema.games.id, ids.game)).run();
  deps.db
    .insert(schema.reviewTaskLinks)
    .values({
      id: 'old-repo-link',
      gameId: ids.game,
      kind: 'round',
      itemId: 'old-repo-round',
      repo: 'old/repo',
      ticket: '12',
      daemon: 'old-daemon',
      commandId: 'dec_0000000000000012',
      commandVersion: 1,
      linkedAt: '2026-01-01T00:00:00Z',
    })
    .run();
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets:
      state === 'closed'
        ? [
            {
              ticket: '12',
              title: 'Unrelated',
              labels: [],
              closedAt: '2026-01-01T01:00:00Z',
              updatedAt: null,
              outcome: 'Closed',
              url: 'https://example.test/issue',
            },
          ]
        : [],
  });
  await reconcileTaskRetirements(deps);
  expect(deps.db.select().from(schema.reviewTaskRetirements).all()).toEqual([]);
});

it('does not send a reminder from an open snapshot after a ticket has closed', async () => {
  const { deps } = world();
  const [githubOwner, githubRepo] = REPO.split('/');
  deps.db.update(schema.games).set({ githubOwner, githubRepo }).where(eq(schema.games.id, ids.game)).run();
  deps.registry.trackerTickets = async () => ({
    stale: false,
    tickets: [
      {
        ticket: '12',
        title: 'Ticket',
        labels: [],
        closedAt: null,
        updatedAt: null,
        outcome: 'Closed',
        url: 'https://example.test/issue',
      },
    ],
  });
  deps.registry.trackerTicket = async () => null;
  expect(await ticketOpenForReminder(deps, `game:${ids.game}`, '12')).toBe(false);
});

it('restores a reopened ticket only after the same linked Command is verified open', async () => {
  const { deps } = world();
  const [githubOwner, githubRepo] = REPO.split('/');
  deps.db.update(schema.games).set({ githubOwner, githubRepo }).where(eq(schema.games.id, ids.game)).run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'castle-game',
      repo: REPO,
      checkoutPath: '/tmp/fixture',
      unit: 'fixture',
      envFile: '/tmp/fixture.env',
      port: 23456,
      status: 'running',
      createdAt: '2026-01-01T00:00:00Z',
    })
    .run();
  postRound(deps.db, {
    id: 'reopened-round',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: SHA,
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  });
  const commandId = 'dec_0000000000000012';
  deps.db
    .insert(schema.reviewTaskLinks)
    .values({
      id: 'link',
      gameId: ids.game,
      kind: 'round',
      itemId: 'reopened-round',
      repo: REPO.toLowerCase(),
      ticket: '12',
      daemon: 'castle-game',
      commandId,
      commandVersion: 1,
      linkedAt: '2026-01-01T00:00:00Z',
    })
    .run();
  let ticketIsOpen = false;
  let commandStatus = 'moot';
  const tracked = {
    ticket: '12',
    title: 'Ticket',
    labels: ['game:castle-game'],
    updatedAt: null,
    outcome: 'Closed',
    url: 'https://example.test/issue',
  };
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets:
      (state === 'open') === ticketIsOpen
        ? [{ ...tracked, closedAt: ticketIsOpen ? null : '2026-01-01T01:00:00Z' }]
        : [],
  });
  deps.registry.trackerTicket = async () => ({
    ...tracked,
    closedAt: ticketIsOpen ? null : '2026-01-01T01:00:00Z',
  });
  deps.aiurClientForGame = async () =>
    ({
      decision: async () => ({
        decision_id: commandId,
        ticket: { identifier: '12' },
        decision_status: commandStatus,
        answer: null,
        active_answer: null,
      }),
    }) as unknown as AiurClient;
  await reconcileTaskRetirements(deps);
  expect(deps.db.select().from(schema.reviewTaskRetirements).get()).toMatchObject({
    reason: 'ticket_closed',
    restoredAt: null,
  });
  ticketIsOpen = true;
  await reconcileTaskRetirements(deps);
  expect(deps.db.select().from(schema.reviewTaskRetirements).get()?.restoredAt).toBeNull();
  commandStatus = 'open';
  await reconcileTaskRetirements(deps);
  expect(deps.db.select().from(schema.reviewTaskRetirements).get()?.restoredAt).toBeTruthy();

  await assertSiblingCommandsStayVisible(deps, commandId);
});

async function assertSiblingCommandsStayVisible(deps: ReturnType<typeof world>['deps'], commandId: string) {
  const newerCommand = 'dec_0000000000000013';
  deps.db
    .insert(schema.reviewTaskLinks)
    .values({
      id: 'newer-link',
      gameId: ids.game,
      kind: 'round',
      itemId: 'reopened-round',
      repo: REPO.toLowerCase(),
      ticket: '12',
      daemon: 'castle-game',
      commandId: newerCommand,
      commandVersion: 1,
      linkedAt: '2026-01-02T00:00:00Z',
    })
    .run();
  let olderOpen = true;
  deps.aiurClientForGame = async () =>
    ({
      decision: async (id: string) => ({
        decision_id: id,
        ticket: { identifier: '12' },
        decision_status: id === commandId && olderOpen ? 'open' : 'moot',
        answer: null,
        active_answer: null,
      }),
    }) as unknown as AiurClient;
  await reconcileTaskRetirements(deps);
  expect(
    deps.db
      .select()
      .from(schema.reviewTaskRetirements)
      .all()
      .filter((row) => !row.restoredAt),
  ).toHaveLength(0);
  olderOpen = false;
  await reconcileTaskRetirements(deps);
  expect(
    deps.db
      .select()
      .from(schema.reviewTaskRetirements)
      .all()
      .filter((row) => !row.restoredAt),
  ).toMatchObject([{ reason: 'command_finished' }]);
}

it('does not deliver a queued review verdict to a closed ticket', async () => {
  const { deps } = world();
  const [githubOwner, githubRepo] = REPO.split('/');
  deps.db.update(schema.games).set({ githubOwner, githubRepo }).where(eq(schema.games.id, ids.game)).run();
  postRound(deps.db, {
    id: 'queued-round',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: SHA,
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  });
  answerRound(deps.db, ids.game, 'queued-round', {
    verdict: 'needs_work',
    notes: 'Adjust this',
    source: 'preview',
    at: '2026-01-01T01:00:00Z',
  });
  const rework = vi.fn().mockResolvedValue(undefined);
  const client = {
    rework,
    ticketTranscript: async () => ({ events: [], nextCursor: null }),
    decisions: async () => [],
  } as unknown as AiurClient;
  let open = false;
  const sync = createReviewSync({
    db: deps.db,
    issues: {
      held: vi.fn().mockResolvedValue(false),
      legacyStarted: vi.fn(),
      integrated: vi.fn(),
      setFidelity: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
    },
    clientForGame: async () => client,
    log: () => {},
    mayDeliver: async () => open,
  });
  await sync();
  expect(rework).not.toHaveBeenCalled();
  open = true;
  await sync();
  expect(rework).toHaveBeenCalledOnce();
});

it('continues retiring closed tickets while a daemon decision read is stalled', async () => {
  const { deps } = world();
  const [githubOwner, githubRepo] = REPO.split('/');
  deps.db.update(schema.games).set({ githubOwner, githubRepo }).where(eq(schema.games.id, ids.game)).run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'castle-game',
      repo: REPO,
      checkoutPath: '/tmp/fixture',
      unit: 'fixture',
      envFile: '/tmp/fixture.env',
      port: 23456,
      status: 'running',
      createdAt: '2026-01-01T00:00:00Z',
    })
    .run();
  postRound(deps.db, {
    id: 'stalled-round',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: SHA,
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  });
  deps.db
    .insert(schema.reviewTaskLinks)
    .values({
      id: 'stalled-link',
      gameId: ids.game,
      kind: 'round',
      itemId: 'stalled-round',
      repo: REPO.toLowerCase(),
      ticket: '12',
      daemon: 'castle-game',
      commandId: 'dec_0000000000000012',
      commandVersion: 1,
      linkedAt: '2026-01-01T00:00:00Z',
    })
    .run();
  let closed = false;
  const ticket = {
    ticket: '12',
    title: 'Ticket',
    labels: [],
    updatedAt: null,
    outcome: 'Closed',
    url: 'https://example.test/issue',
  };
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets: (state === 'closed') === closed ? [{ ...ticket, closedAt: closed ? '2026-01-01T01:00:00Z' : null }] : [],
  });
  deps.registry.trackerTicket = async () => ({
    ...ticket,
    closedAt: closed ? '2026-01-01T01:00:00Z' : null,
  });
  const decision = vi.fn(() => new Promise<never>(() => {}));
  deps.aiurClientForGame = async () => ({ decision }) as unknown as AiurClient;
  vi.useFakeTimers();
  const stop = startTaskRetirementSweep(deps);
  try {
    await vi.waitFor(() => expect(decision).toHaveBeenCalled());
    closed = true;
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() =>
      expect(deps.db.select().from(schema.reviewTaskRetirements).get()).toMatchObject({
        itemId: 'stalled-round',
        reason: 'ticket_closed',
        restoredAt: null,
      }),
    );
  } finally {
    stop();
    vi.useRealTimers();
  }
});

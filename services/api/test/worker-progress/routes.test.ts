import { schema } from '@ogm/db';
import type { AiurClient } from '@ogm/aiur-client';
import { eq } from 'drizzle-orm';
import { HttpError } from '../../src/app/errors.js';
import { insertChatRow } from '../../src/build-chat/store.js';
import { postRound } from '../../src/review-rounds/store.js';
import { recordReview } from '../../src/reviews/store.js';
import { markReviewAnswered, observeReviewState } from '../../src/review-rounds/answer-guard.js';
import { describe, expect, it, vi } from 'vitest';
import { asUser, installUsers, makeApp, makeDeps, lookupIn } from '../helpers.js';
import { plain } from './plain-conversation.js';

const user = 'u_60000000-0000-4000-8000-000000000001';
const outsider = 'u_60000000-0000-4000-8000-000000000002';
const game = 'g_60000000-0000-4000-8000-000000000001';
const at = '2026-11-01T00:00:00.000Z';
/* The revision is a hash of the rows and the two flags beside them (#4809). */
const HISTORY = { cursor: 4, completed: [{ ticket: '11', seq: 4, at }], revision: expect.any(String) };
describe('worker progress route', () => {
  it('returns empty progress and commands for a game without a repository', async () => {
    const deps = makeDeps();
    deps.config.instanceOwnerId = user;
    deps.db
      .insert(schema.games)
      .values({
        id: game,
        ownerId: user,
        title: 'Draft',
        slug: 'draft',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: at,
      })
      .run();
    installUsers(deps, [
      {
        kind: 'user',
        userId: user,
        platformRole: 'none',
        capability: 'creator',
        email: 'owner@example.test',
      },
    ]);
    const client = vi.fn().mockRejectedValue(new Error('no daemon'));
    deps.aiurClientForGame = client;
    const { app } = await makeApp(deps);
    const progress = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect(progress.status).toBe(200);
    expect(await progress.json()).toMatchObject({ workers: [], daemonUnavailable: false, trackerStale: false });
    const completed = await app.request(`/api/v1/games/${game}/tickets/completed`, { headers: asUser(user) });
    expect(completed.status).toBe(200);
    expect(await completed.json()).toEqual({ tickets: [], stale: false });
    const commands = await app.request('/api/v1/me/commands?includeQuestions=1', { headers: asUser(user) });
    expect(commands.status).toBe(200);
    const commandBody = await commands.json();
    expect(commandBody).toMatchObject({ commands: [] });
    expect(commandBody).not.toHaveProperty('unavailable');
    expect(client).not.toHaveBeenCalled();
  });

  it('does not report an absent daemon for a linked game with no open tickets', async () => {
    const deps = makeDeps();
    deps.config.instanceOwnerId = user;
    deps.db
      .insert(schema.games)
      .values({
        id: game,
        ownerId: user,
        title: 'Idle',
        slug: 'idle',
        githubOwner: 'owner',
        githubRepo: 'repo',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: at,
      })
      .run();
    installUsers(deps, [
      {
        kind: 'user',
        userId: user,
        platformRole: 'none',
        capability: 'creator',
        email: 'owner@example.test',
      },
    ]);
    deps.aiurClientForGame = async () => {
      throw new HttpError(409, 'daemon_not_found');
    };
    deps.registry.trackerTickets = async () => ({ stale: false, tickets: [] });
    const { app } = await makeApp(deps);
    const progress = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect(await progress.json()).toMatchObject({ workers: [], daemonUnavailable: false });
    const commands = await app.request('/api/v1/me/commands?includeQuestions=1', { headers: asUser(user) });
    expect(await commands.json()).not.toHaveProperty('unavailable');
    deps.registry.trackerTickets = async () => ({
      stale: false,
      tickets: [
        {
          ticket: '12',
          title: 'Active',
          labels: ['game:idle'],
          closedAt: null,
          updatedAt: at,
          outcome: 'Closed',
          url: 'https://example.test/12',
        },
      ],
    });
    const incomplete = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect(await incomplete.json()).toMatchObject({ daemonUnavailable: true });
    const unavailable = await app.request('/api/v1/me/commands?includeQuestions=1', { headers: asUser(user) });
    expect(await unavailable.json()).toMatchObject({ unavailable: true });
  });

  it('only exposes a game worker summary to an authorized creator', async () => {
    const deps = makeDeps();
    deps.db
      .insert(schema.games)
      .values({
        id: game,
        ownerId: user,
        title: 'Game',
        slug: 'test-game',
        githubOwner: 'owner',
        githubRepo: 'shared',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: at,
      })
      .run();
    deps.db
      .insert(schema.aiurEvents)
      .values({
        daemonSlug: 'test-game',
        seq: 4,
        ticket: '11',
        topic: 'ticket.11.lifecycle.changed',
        payload: JSON.stringify({ lifecycle: 'completed', lifecycle_source: 'tracker' }),
        observedAt: at,
      })
      .run();
    installUsers(deps, [
      {
        kind: 'user',
        userId: user,
        platformRole: 'none',
        capability: 'creator',
        email: 'owner@example.test',
      },
      {
        kind: 'user',
        userId: outsider,
        platformRole: 'none',
        capability: 'creator',
        email: 'other@example.test',
      },
    ]);
    const state = vi.fn().mockResolvedValue({
      running: [
        { issue_identifier: '12', title: 'Forest backdrop', runtime_seconds: 10, workspace_path: '/private/path' },
      ],
    });
    const progress = vi
      .fn()
      .mockResolvedValue({ progress: { status: 'known', percent: 50 }, events: [{ label: 'Working' }] });
    const sendMessage = vi.fn().mockResolvedValue({ request_id: 'receipt' });
    const ticketTranscript = vi.fn().mockResolvedValue({
      events: [
        { body: 'Worker reply', role: 'assistant', timestamp: '9999-01-01T00:00:00Z' },
        { body: 'private tool output', role: 'tool' },
      ],
      nextCursor: null,
    });
    deps.aiurClientForGame = async () =>
      ({ state, progress, ticketTranscript, message: sendMessage }) as unknown as AiurClient;
    const { app } = await makeApp(deps);
    const denied = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(outsider) });
    expect(denied.status).toBeGreaterThanOrEqual(400);
    expect(state).not.toHaveBeenCalled();
    const tracker = vi.fn(async (_repo, state: string) =>
      state === 'closed'
        ? {
            stale: false,
            tickets: [
              {
                ticket: '11',
                title: 'Done',
                outcome: 'Completed',
                closedAt: at,
                url: 'https://github.com/owner/shared/issues/11',
                labels: ['game:test-game'],
              },
              {
                ticket: '99',
                title: 'Other',
                outcome: 'Completed',
                closedAt: at,
                url: 'https://github.com/owner/shared/issues/99',
                labels: ['game:other'],
              },
            ],
          }
        : {
            stale: false,
            tickets: [
              {
                ticket: '12',
                title: 'Forest backdrop',
                outcome: 'Closed',
                closedAt: null,
                updatedAt: '2026-11-01T00:00:00Z',
                url: 'https://github.com/owner/shared/issues/12',
                labels: ['game:test-game', 'agent:ci-wait'],
              },
            ],
          },
    );
    Object.assign(deps.registry, { trackerTickets: tracker, trackerTicket: lookupIn(tracker) });
    const deniedHistory = await app.request(`/api/v1/games/${game}/tickets/completed`, { headers: asUser(outsider) });
    expect(deniedHistory.status).toBeGreaterThanOrEqual(400);
    expect(tracker).not.toHaveBeenCalled();
    const historyResponse = await app.request(`/api/v1/games/${game}/tickets/completed`, { headers: asUser(user) });
    expect(await historyResponse.json()).toEqual({
      tickets: [
        {
          ticket: '11',
          title: 'Done',
          outcome: 'Completed',
          closedAt: at,
          url: 'https://github.com/owner/shared/issues/11',
          jobId: null,
        },
      ],
      stale: false,
    });
    const conversation = vi.fn().mockResolvedValue([{ text: 'A creator message' }]);
    deps.registry.ticketConversation = conversation;
    const otherConversation = await app.request(`/api/v1/games/${game}/tickets/99/conversation`, {
      headers: asUser(user),
    });
    expect(otherConversation.status).toBe(404);
    expect(conversation).not.toHaveBeenCalled();
    const ownConversation = await app.request(`/api/v1/games/${game}/tickets/11/conversation`, {
      headers: asUser(user),
    });
    expect(plain(await ownConversation.json())).toEqual({
      messages: [{ text: 'A creator message' }, { text: 'Working' }, { text: 'Worker reply' }],
      workerUnavailable: false,
    });
    expect(conversation).toHaveBeenCalledWith({ owner: 'owner', name: 'shared' }, '11', ['test-game'], false);
    // An Executor-filed ticket still running has no job, yet its review card must open its conversation (#1110).
    const runningConversation = await app.request(`/api/v1/games/${game}/tickets/12/conversation`, {
      headers: asUser(user),
    });
    expect(runningConversation.status).toBe(200);
    expect(conversation).toHaveBeenLastCalledWith({ owner: 'owner', name: 'shared' }, '12', ['test-game'], false);
    recordReview(deps.db, {
      gameId: game,
      command: {
        game_id: game,
        job_id: null,
        ticket: '12',
        command_id: 'review-1',
        decision_id: 'decision-1',
        title: 'Forest',
        question: 'Which?',
        version: 1,
        blocking: false,
        opened_at: at,
        options: [{ id: 'a', label: 'Option A' }],
      },
      optionId: 'a',
      review: {
        likes: ['a'],
        dislikes: [],
        liked_notes: [{ option_id: 'a', reason: 'Favorite' }],
        notes: 'More contrast',
      },
      at,
    });
    const reviewedConversation = await app.request(`/api/v1/games/${game}/tickets/12/conversation`, {
      headers: asUser(user),
    });
    expect(plain(await reviewedConversation.json()).messages).toContainEqual({
      text: 'Liked Option A: Favorite\nMore contrast',
      actor: 'creator',
      decision: { id: expect.any(String), notes: 'Favorite\nMore contrast' },
    });
    deps.db.delete(schema.commandReviews).where(eq(schema.commandReviews.gameId, game)).run();
    deps.db
      .insert(schema.appMeta)
      .values({
        key: 'review:preview-verdict:preview-test',
        value: JSON.stringify({ gameId: game, ticket: '12', message: 'Preview: soften edges', at }),
      })
      .run();
    const previewConversation = await app.request(`/api/v1/games/${game}/tickets/12/conversation`, {
      headers: asUser(user),
    });
    expect(plain(await previewConversation.json()).messages).toContainEqual({
      actor: 'creator',
      text: 'Preview: soften edges',
    });
    deps.db.delete(schema.appMeta).where(eq(schema.appMeta.key, 'review:preview-verdict:preview-test')).run();
    const send = (ticket: string, userId: string, id = 'message-1') =>
      app.request(`/api/v1/games/${game}/tickets/${ticket}/conversation`, {
        method: 'POST',
        headers: { ...asUser(userId), 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'Hello worker', id }),
      });
    expect((await send('99', user)).status).toBe(404);
    expect((await send('12', outsider)).status).toBeGreaterThanOrEqual(400);
    expect(sendMessage).not.toHaveBeenCalled();
    expect((await send('12', user)).status).toBe(200);
    expect(sendMessage).toHaveBeenCalledWith('12', 'Hello worker', 'message-1', expect.any(AbortSignal), []);
    expect((await send('12', user)).status).toBe(200);
    expect(sendMessage).toHaveBeenCalledOnce();
    sendMessage.mockResolvedValueOnce({ request_id: 'receipt', warning: 'outcome_unknown' });
    expect((await send('12', user, 'message-2')).status).toBe(502);
    conversation.mockRejectedValueOnce(new Error('ticket_not_found'));
    expect((await send('12', user)).status).toBeGreaterThanOrEqual(400);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    progress.mockRejectedValueOnce(new Error('daemon unavailable'));
    const offline = await app.request(`/api/v1/games/${game}/tickets/12/conversation`, { headers: asUser(user) });
    expect(plain(await offline.json())).toEqual({
      messages: [
        { text: 'A creator message' },
        { text: 'Hello worker' },
        { text: 'Hello worker', pending: true, id: 'message-2' },
        { text: 'Worker reply' },
      ],
      workerUnavailable: true,
    });
    expect((await send('12', user, 'message-2')).status).toBe(200);
    expect(sendMessage).toHaveBeenLastCalledWith('12', 'Hello worker', 'message-2', expect.any(AbortSignal), []);
    deps.db.update(schema.games).set({ githubRepo: 'new-repo' }).where(eq(schema.games.id, game)).run();
    const relinked = await app.request(`/api/v1/games/${game}/tickets/12/conversation`, { headers: asUser(user) });
    expect(plain(await relinked.json()).messages).not.toContainEqual({ text: 'Hello worker' });
    deps.db.update(schema.games).set({ githubRepo: 'shared' }).where(eq(schema.games.id, game)).run();
    const image = await deps.blobStore.put(new Uint8Array([1, 2, 3]), 'image/png');
    const chatKey = `ticket:${game}:owner/shared:12`;
    insertChatRow(deps.sqlite, { id: 'm_legacy', jobId: chatKey, actor: 'creator', kind: 'text', text: 'Image' });
    deps.sqlite
      .prepare(
        `INSERT INTO build_chat_attachments (id, job_id, creator_id, message_id, kind, name, mime, blob_hash, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('a_legacy', chatKey, user, 'm_legacy', 'image', 'sky.png', 'image/png', image.hash, 3, at);
    const withImage = await app.request(`/api/v1/games/${game}/tickets/12/conversation`, { headers: asUser(user) });
    expect(plain(await withImage.json()).messages).toContainEqual({
      text: 'Image',
      images: [
        { name: 'sky.png', id: image.hash, url: `https://app.example.test/blobs/sha256/${image.hash.slice(7)}` },
      ],
    });
    state.mockResolvedValue({
      running: [],
      idle: [{ issue_identifier: '12', title: 'Forest backdrop', runtime_seconds: 10, state: 'agent:ci-wait' }],
    });
    const response = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect(await response.json()).toEqual({
      workers: [
        {
          ticket: '12',
          title: 'Forest backdrop',
          elapsedSeconds: 10,
          state: 'ci-wait',
          percent: null,
          etaSeconds: null,
          source: 'unknown',
        },
      ],
      daemonUnavailable: false,
      trackerStale: false,
      ...HISTORY,
    });
    state.mockResolvedValue({ running: [{ issue_identifier: '12', title: 'Forest backdrop' }] });
    const resumed = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect(await resumed.json()).toMatchObject({ workers: [{ ticket: '12', percent: 50, source: 'daemon' }] });
    progress.mockResolvedValueOnce({ progress: { status: 'unknown' } });
    const resumedUnknown = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect(await resumedUnknown.json()).toMatchObject({
      workers: [{ ticket: '12', state: 'in-progress', percent: null, source: 'unknown' }],
    });
    state.mockResolvedValue({
      running: [
        { issue_identifier: '13', title: 'New game ticket' },
        { issue_identifier: '14', title: 'Other game ticket' },
      ],
    });
    deps.registry.trackerTicket = vi.fn(async (_repo, id) => ({
      ticket: id,
      title: id === '13' ? 'New game ticket' : 'Other game ticket',
      labels: [id === '13' ? 'game:test-game' : 'game:other'],
      closedAt: null,
      updatedAt: null,
      outcome: 'Closed',
      url: 'https://github.com/owner/shared/issues/' + id,
    }));
    const newWorker = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect((await newWorker.json()).workers.map((worker: { ticket: string }) => worker.ticket)).toEqual(['13', '12']);
    deps.db
      .insert(schema.jobs)
      .values({
        id: 'j_stale',
        gameId: game,
        branchId: 'main',
        creatorId: user,
        kind: 'new_game',
        complexity: 1,
        state: 'done',
        start: 'now',
        slot: 'new_game',
        plan: '{}',
        reservation: '{}',
        hardCapMicroUsd: 0,
        aiurRepo: 'owner/shared',
        aiurIssueNumber: 15,
        createdAt: at,
        updatedAt: at,
      })
      .run();
    state.mockResolvedValue({ running: [{ issue_identifier: '15', title: 'New game', runtime_seconds: 0 }] });
    deps.registry.trackerTicket = vi.fn().mockResolvedValue(null);
    const staleWorker = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect((await staleWorker.json()).workers.map((worker: { ticket: string }) => worker.ticket)).not.toContain('15');
    expect(deps.registry.trackerTicket).toHaveBeenCalledWith({ owner: 'owner', name: 'shared' }, '15');
    deps.registry.trackerTickets = vi.fn().mockResolvedValue({
      stale: true,
      tickets: [
        {
          ticket: '15',
          title: 'New game',
          labels: [],
          closedAt: null,
          updatedAt: at,
          outcome: 'Closed',
          url: 'https://example.test/15',
        },
      ],
    });
    const staleSnapshot = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect((await staleSnapshot.json()).workers).toEqual([]);
    deps.registry.trackerTicket = vi.fn().mockRejectedValue(new Error('Ticket lookup failed (404)'));
    const lookupFailure = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect((await lookupFailure.json()).daemonUnavailable).toBe(true);
    deps.registry.trackerTickets = tracker;
    deps.db.update(schema.jobs).set({ state: 'running' }).where(eq(schema.jobs.id, 'j_stale')).run();
    deps.aiurClientForGame = async () => {
      throw new HttpError(409, 'daemon_not_found');
    };
    const missingActiveDaemon = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect((await missingActiveDaemon.json()).daemonUnavailable).toBe(true);
    deps.db.delete(schema.jobs).where(eq(schema.jobs.id, 'j_stale')).run();
    const message = vi.fn().mockResolvedValue({ request_id: 'r' });
    const decisions = vi.fn().mockResolvedValue([]);
    deps.aiurClientForGame = async () => ({ decisions, message }) as unknown as AiurClient;
    tracker.mockImplementation(async () => ({
      stale: false,
      tickets: [
        {
          ticket: '12',
          title: 'Forest backdrop',
          outcome: 'Closed',
          closedAt: null,
          updatedAt: at,
          url: 'https://github.com/owner/shared/issues/12',
          labels: ['game:test-game', 'agent:human-review'],
        },
      ],
    }));
    deps.registry.reviewEpisode = async () => '100@2026-01-01T00:00:00Z';
    const missing = `/api/v1/games/${game}/tickets/12/missing-review`;
    deps.registry.reviewEpisode = async () => null;
    expect((await app.request(missing, { method: 'POST', headers: asUser(user) })).status).toBe(404);
    deps.registry.reviewEpisode = async () => {
      throw new Error('unavailable');
    };
    expect((await app.request(missing, { method: 'POST', headers: asUser(user) })).status).toBe(503);
    expect(message).not.toHaveBeenCalled();
    deps.registry.reviewEpisode = async () => '100@2026-01-01T00:00:00Z';
    markReviewAnswered(deps.db, game, '12');
    expect((await app.request(missing, { method: 'POST', headers: asUser(user) })).status).toBe(409);
    expect(message).not.toHaveBeenCalled();
    observeReviewState(deps.db, game, '12', true);
    observeReviewState(deps.db, game, '12', false);
    expect((await app.request(missing, { method: 'POST', headers: asUser(outsider) })).status).toBeGreaterThanOrEqual(
      400,
    );
    expect(message).not.toHaveBeenCalled();
    expect((await app.request(missing, { method: 'POST', headers: asUser(user) })).status).toBe(200);
    expect(message).toHaveBeenCalledWith(
      '12',
      expect.stringContaining('no review media'),
      'review-target:12:100',
      expect.any(AbortSignal),
    );
    decisions.mockRejectedValueOnce(new Error('daemon unavailable'));
    expect((await app.request(missing, { method: 'POST', headers: asUser(user) })).status).toBeGreaterThanOrEqual(500);
    expect(message).toHaveBeenCalledOnce();
    postRound(deps.db, {
      id: 'round',
      gameId: game,
      track: 'art',
      phase: 'concept',
      category: 'art',
      round: 1,
      ticket: '12',
      sha: 'a'.repeat(40),
      media: '[]',
      postedAt: at,
    });
    deps.db
      .update(schema.reviewRounds)
      .set({ verdict: 'approved', verdictAt: at, verdictSource: 'comment' })
      .where(eq(schema.reviewRounds.id, 'round'))
      .run();
    const history = await app.request(`/api/v1/games/${game}/review-rounds?includeGameplay=1&historyTicket=12`, {
      headers: asUser(user),
    });
    expect((await history.json()).rounds).toEqual([
      expect.objectContaining({ id: 'round', ticket: '12', verdict: 'approved' }),
    ]);
    const otherHistory = await app.request(`/api/v1/games/${game}/review-rounds?includeGameplay=1&historyTicket=99`, {
      headers: asUser(user),
    });
    expect((await otherHistory.json()).rounds).toEqual([]);
    deps.db
      .update(schema.reviewRounds)
      .set({ verdict: null, verdictAt: null, verdictSource: null })
      .where(eq(schema.reviewRounds.id, 'round'))
      .run();
    expect((await app.request(missing, { method: 'POST', headers: asUser(user) })).status).toBe(409);
    expect(message).toHaveBeenCalledOnce();
    tracker.mockImplementation(async () => ({
      stale: false,
      tickets: [
        {
          ticket: '12',
          title: 'Forest backdrop',
          outcome: 'Closed',
          closedAt: null,
          updatedAt: '2026-11-01T00:00:00Z',
          url: 'https://github.com/owner/shared/issues/12',
          labels: ['game:test-game', 'agent:ci-wait'],
        },
      ],
    }));
    deps.aiurClientForGame = async () => {
      throw new HttpError(409, 'daemon_not_found');
    };
    const noDaemon = await app.request(`/api/v1/games/${game}/workers`, { headers: asUser(user) });
    expect(await noDaemon.json()).toEqual({
      workers: [
        {
          ticket: '12',
          title: 'Forest backdrop',
          state: 'ci-wait',
          percent: null,
          etaSeconds: null,
          source: 'unknown',
        },
      ],
      daemonUnavailable: true,
      trackerStale: false,
      ...HISTORY,
    });
  });
});

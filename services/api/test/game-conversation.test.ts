import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { isAgentRoute } from '../src/app/agent-routes.js';
import type { GameConversationAdapter } from '../src/game-conversation/adapter.js';
import { setPaidApisDuringGameplay } from '../src/gameplay/policy.js';
import { asUser, demoteToPlayer, installUsers, makeApp, makeDeps } from './helpers.js';

const editor = 'u_51000000-0000-4000-8000-000000000001';
const player = 'u_51000000-0000-4000-8000-000000000002';
const guest = 'u_51000000-0000-4000-8000-000000000003';
const gameId = 'g_51000000-0000-4000-8000-000000000004';
const path = `/api/v1/games/${gameId}/conversation/messages`;
const editPath = `${path}?branch=main`;
const request = { requestId: 'message-1', message: '  Hi from the game  ' };

const proposal = {
  kind: 'feature',
  complexity: 1,
  plan: {
    title: 'Forest road',
    summary: 'Widen the road near the camp.',
    scope: { included: ['camp road'], excluded: [] },
    tickets: [{ key: 'road', skills: [], dependsOn: [], acceptanceCriteria: ['The bend is wider.'] }],
  },
} as const;

it('mounts the conversation context under /api/v1', async () => {
  const { mounted } = await makeApp();
  expect(mounted).toContainEqual({ prefix: '/api/v1', file: 'game-conversation/routes.ts' });
});

it('requires a fresh creator session to confirm conversation work without blocking player chat', async () => {
  const conversation = '/api/v1/games/g/conversation/messages';
  const confirmation = `${conversation}/turn/confirm`;
  const deps = makeDeps();
  deps.registry.principalResolvers.push(async (c) => {
    const kind = c.req.header('x-test-kind');
    if (!kind) return null;
    c.set('agentAuthenticated', kind === 'fresh');
    return {
      kind: 'user',
      userId: 'u',
      capability: kind === 'player' ? 'player' : 'creator',
      platformRole: 'none',
    };
  });
  const app = createApp(deps);
  app.all('*', (c) => c.text('ok'));
  expect(isAgentRoute(conversation, 'POST')).toBe(false);
  expect(isAgentRoute(confirmation, 'POST')).toBe(true);
  expect((await app.request(confirmation, { method: 'POST', headers: { 'x-test-kind': 'stale' } })).status).toBe(401);
  expect((await app.request(confirmation, { method: 'POST', headers: { 'x-test-kind': 'player' } })).status).toBe(403);
  expect((await app.request(confirmation, { method: 'POST', headers: { 'x-test-kind': 'fresh' } })).status).toBe(200);
});

async function setup(adapter?: GameConversationAdapter) {
  const deps = makeDeps();
  deps.gameConversation = adapter;
  deps.config.gameConversationEnabled = Boolean(adapter);
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: editor,
      title: 'Example',
      visibility: 'listed',
      repoVisibility: 'private',
      publishedReleaseId: 'release-1',
      createdAt: '2026-12-15T00:00:00.000Z',
    })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: editor, platformRole: 'none', capability: 'creator', email: 'editor@example.test' },
    { kind: 'user', userId: player, platformRole: 'none', capability: 'player', email: 'player@example.test' },
    { kind: 'user', userId: guest, platformRole: 'none', capability: 'player', email: 'guest@example.test' },
  ]);
  const { app } = await makeApp(deps);
  const post = (url: string, userId: string, body: unknown) =>
    app.request(url, {
      method: 'POST',
      headers: { ...asUser(userId), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { app, deps, post };
}

it('saves a greeting and a single reply without making a build or a ticket', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  const { app, deps, post } = await setup({ answer });
  const sent = await post(editPath, editor, request);
  expect(sent.status).toBe(200);
  expect(sent.headers.get('cache-control')).toBe('private, no-store');
  const turn = await sent.json();
  expect(turn).toMatchObject({ message: request.message, reply: 'Hello!', jobId: null });
  expect(answer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ turnId: turn.id, message: request.message }),
  );
  expect(await (await post(editPath, editor, request)).json()).toEqual(turn);
  expect(answer).toHaveBeenCalledOnce();
  expect((await post(editPath, editor, { ...request, message: 'changed' })).status).toBe(409);
  expect(await (await app.request(editPath, { headers: asUser(editor) })).json()).toMatchObject({ messages: [turn] });
  deps.db
    .insert(schema.branches)
    .values(
      [
        { id: 'main-id', name: 'main', gitRef: 'main' },
        { id: 'draft-id', name: 'draft', gitRef: 'draft' },
      ].map((branch) => ({
        ...branch,
        gameId,
        status: 'active' as const,
        createdBy: editor,
        createdAt: turn.sentAt,
      })),
    )
    .run();
  const alias = await app.request(`${path}?branch=main-id`, { headers: asUser(editor) });
  expect(await alias.json()).toMatchObject({ messages: [turn] });
  const draft = await app.request(`${path}?branch=draft-id`, { headers: asUser(editor) });
  expect(await draft.json()).toMatchObject({ messages: [] });
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
  expect(deps.db.select().from(schema.jobTickets).all()).toEqual([]);
});

it('retries a failed reply with the same turn receipt and protects the history from another player', async () => {
  const answer = vi
    .fn()
    .mockRejectedValueOnce(new Error('daemon unavailable'))
    .mockResolvedValueOnce({ reply: 'Find the silver key.' });
  const { app, post } = await setup({ answer });
  expect((await post(path, player, request)).status).toBe(502);
  const recovered = await post(path, player, request);
  expect(recovered.status).toBe(200);
  expect(answer.mock.calls[0]?.[0].turnId).toBe(answer.mock.calls[1]?.[0].turnId);
  const stranger = await app.request(path, { headers: asUser(guest) });
  expect(stranger.status).toBe(200);
  expect(await stranger.json()).toEqual({ messages: [], nextAfter: 0 });
});

it('fences history, sends and confirmations to the account the browser expected', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Shall I queue it?', proposal });
  const { app, deps, post } = await setup({ answer });
  const sent = await post(editPath, editor, request);
  expect(sent.status).toBe(200);
  const turn = await sent.json();
  const confirmation = `${path}/${turn.id}/confirm?branch=main`;
  const staleHeaders = { ...asUser(editor), 'x-ogm-expected-user-id': guest };

  const history = await app.request(editPath, { headers: staleHeaders });
  const send = await app.request(editPath, {
    method: 'POST',
    headers: { ...staleHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ ...request, requestId: 'stale-message' }),
  });
  const confirm = await app.request(confirmation, { method: 'POST', headers: staleHeaders });

  for (const response of [history, send, confirm]) {
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'conversation_account_changed' });
  }
  expect(answer).toHaveBeenCalledOnce();
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toHaveLength(1);
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
  expect(deps.db.select().from(schema.jobTickets).all()).toEqual([]);

  const current = await app.request(editPath, {
    headers: { ...asUser(editor), 'x-ogm-expected-user-id': editor },
  });
  expect(current.status).toBe(200);
  expect(current.headers.get('x-ogm-user-id')).toBe(editor);
  expect(await current.json()).toMatchObject({ messages: [turn] });
});

it('admits only an explicitly confirmed proposal and reuses its job on retry', async () => {
  const { deps, post } = await setup({ answer: vi.fn().mockResolvedValue({ reply: 'Shall I queue it?', proposal }) });
  const sent = await post(editPath, editor, request);
  expect(sent.status).toBe(200);
  const turn = await sent.json();
  expect(turn).toMatchObject({ proposal, jobId: null });
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(0);
  const confirmation = `${path}/${turn.id}/confirm?branch=main`;
  expect((await post(confirmation, player, {})).status).toBe(403);
  const premature = await post('/api/v1/jobs', editor, {
    ...proposal,
    gameId,
    branchId: 'main',
    start: 'now',
    idempotencyKey: `chat:${turn.id}`,
  });
  expect(premature.status).toBe(403);
  const accepted = await post(confirmation, editor, {});
  expect(accepted.status).toBe(202);
  const queued = await accepted.json();
  expect(queued.jobId).toBeTruthy();
  expect(await (await post(confirmation, editor, {})).json()).toEqual(queued);
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(1);
  demoteToPlayer(deps, 'editor@example.test');
  expect((await post(confirmation, editor, {})).status).toBe(403);
});

it('drops an agent proposal in player chat and never falls back to ticket creation when unavailable', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Find the silver key.', proposal });
  const { deps, post } = await setup({ answer });
  const sent = await post(path, player, request);
  expect(await sent.json()).toMatchObject({ reply: 'Find the silver key.', proposal: null });
  expect((await post(editPath, player, request)).status).toBe(403);
  deps.config.gameConversationEnabled = false;
  expect((await post(path, player, { ...request, requestId: 'disabled' })).status).toBe(503);
  expect(answer).toHaveBeenCalledOnce();
  const unavailable = await setup();
  unavailable.deps.config.gameConversationEnabled = true;
  expect((await unavailable.post(editPath, editor, request)).status).toBe(503);
  expect(unavailable.deps.db.select().from(schema.gameConversationTurns).all()).toEqual([]);
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
  expect(unavailable.deps.db.select().from(schema.jobs).all()).toEqual([]);
});

it('preserves direct job idempotency keys while conversation is disabled', async () => {
  const { deps, post } = await setup();
  const response = await post('/api/v1/jobs', editor, {
    ...proposal,
    gameId,
    branchId: 'main',
    start: 'now',
    idempotencyKey: 'chat:legacy-caller',
  });
  expect(response.status).toBe(202);
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(1);
});

it('keeps existing proposal keys reserved while conversation is temporarily disabled', async () => {
  const { deps, post } = await setup({ answer: vi.fn().mockResolvedValue({ reply: 'Shall I queue it?', proposal }) });
  const turn = await (await post(editPath, editor, request)).json();
  deps.config.gameConversationEnabled = false;
  const direct = await post('/api/v1/jobs', editor, {
    ...proposal,
    gameId,
    branchId: 'main',
    start: 'now',
    idempotencyKey: `chat:${turn.id}`,
  });
  expect(direct.status).toBe(403);
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
  deps.config.gameConversationEnabled = true;
  expect((await post(`${path}/${turn.id}/confirm?branch=main`, editor, {})).status).toBe(202);
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(1);
});

it('keeps a refused confirmation in history and clears the refusal when later admitted', async () => {
  const { app, deps, post } = await setup({
    answer: vi.fn().mockResolvedValue({ reply: 'Shall I queue it?', proposal }),
  });
  const sent = await post(editPath, editor, request);
  const turn = await sent.json();
  const before = await (await app.request(editPath, { headers: asUser(editor) })).json();
  deps.config.defaultDailyAllowanceConfigured = true;
  deps.config.defaultDailyAllowanceMicroUsd = 1;
  const confirmation = `${path}/${turn.id}/confirm?branch=main`;
  const refused = await post(confirmation, editor, {});
  expect(refused.status).toBe(402);
  const read = await app.request(`${editPath}&after=${before.nextAfter}`, { headers: asUser(editor) });
  expect(read.status).toBe(200);
  const refusedHistory = await read.json();
  expect(refusedHistory).toMatchObject({
    messages: [{ admissionError: 'allowance_exceeded', jobId: null }],
  });
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);

  deps.config.defaultDailyAllowanceConfigured = false;
  const retried = await post(confirmation, editor, {});
  expect(retried.status).toBe(202);
  expect(await retried.json()).toMatchObject({ admissionError: null, jobId: expect.any(String) });
  const admittedHistory = await app.request(`${editPath}&after=${refusedHistory.nextAfter}`, {
    headers: asUser(editor),
  });
  expect(await admittedHistory.json()).toMatchObject({
    messages: [{ admissionError: null, jobId: expect.any(String) }],
  });
});

it('enforces the paid-provider switch before a gameplay conversation dispatch', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  const { app, deps } = await setup({ answer });
  const send = () =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(player), 'content-type': 'application/json', origin: 'https://games.example.test' },
      body: JSON.stringify(request),
    });
  const blocked = await send();
  expect(blocked.status).toBe(403);
  expect(await blocked.json()).toMatchObject({ error: 'paid_apis_off_during_gameplay' });
  expect(answer).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toEqual([]);
  setPaidApisDuringGameplay(deps.db, true);
  expect((await send()).status).toBe(200);
  expect(answer).toHaveBeenCalledOnce();
});

it('does not return an editor reply after the editor is demoted during the provider call', async () => {
  let finish!: (answer: { reply: string }) => void;
  const answer = vi.fn(() => new Promise<{ reply: string }>((resolve) => (finish = resolve)));
  const { deps, post } = await setup({ answer });
  const pending = post(editPath, editor, request);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  demoteToPlayer(deps, 'editor@example.test');
  finish({ reply: 'Private edit reply' });
  expect((await pending).status).toBe(403);
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toMatchObject([{ reply: null }]);
});

it('does not return a reply after the session is revoked during the provider call', async () => {
  let finish!: (answer: { reply: string }) => void;
  const answer = vi.fn(() => new Promise<{ reply: string }>((resolve) => (finish = resolve)));
  const { deps, post } = await setup({ answer });
  const resolve = deps.registry.principalResolvers[0]!;
  let active = true;
  deps.registry.principalResolvers[0] = (c) => (active ? resolve(c) : Promise.resolve(null));
  const pending = post(editPath, editor, request);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  active = false;
  finish({ reply: 'Private reply' });
  expect((await pending).status).toBe(403);
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toMatchObject([{ reply: null }]);
});

it('does not return a reply if the account becomes read-only during the provider call', async () => {
  let finish!: (answer: { reply: string }) => void;
  const answer = vi.fn(() => new Promise<{ reply: string }>((resolve) => (finish = resolve)));
  const { deps, post } = await setup({ answer });
  const resolve = deps.registry.principalResolvers[0]!;
  let readOnly = false;
  deps.registry.principalResolvers[0] = async (c) => {
    const principal = await resolve(c);
    return principal?.kind === 'user' && readOnly ? { ...principal, platformRole: 'qa' } : principal;
  };
  const pending = post(path, player, request);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  readOnly = true;
  finish({ reply: 'Private reply' });
  expect((await pending).status).toBe(403);
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toMatchObject([{ reply: null }]);
});

it('returns replies and confirmed work after an incremental history cursor', async () => {
  let finish!: (answer: { reply: string; proposal: typeof proposal }) => void;
  const answer = vi.fn(
    () => new Promise<{ reply: string; proposal: typeof proposal }>((resolve) => (finish = resolve)),
  );
  const { app, post } = await setup({ answer });
  const pending = post(editPath, editor, request);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  const first = await (await app.request(editPath, { headers: asUser(editor) })).json();
  expect(first.messages).toMatchObject([{ reply: null, jobId: null }]);

  finish({ reply: 'Shall I queue it?', proposal });
  const sent = await pending;
  expect(sent.status).toBe(200);
  const turn = await sent.json();
  const replied = await (await app.request(`${editPath}&after=${first.nextAfter}`, { headers: asUser(editor) })).json();
  expect(replied.messages).toMatchObject([{ id: turn.id, reply: 'Shall I queue it?', proposal }]);

  expect((await post(`${path}/${turn.id}/confirm?branch=main`, editor, {})).status).toBe(202);
  const queued = await (
    await app.request(`${editPath}&after=${replied.nextAfter}`, { headers: asUser(editor) })
  ).json();
  expect(queued.messages).toMatchObject([{ id: turn.id, jobId: expect.any(String) }]);
});

it('includes an earlier turn updated between history pages without leaking another player’s turns', async () => {
  const { app, deps } = await setup({ answer: vi.fn().mockResolvedValue({ reply: 'Hello!' }) });
  deps.db
    .insert(schema.gameConversationTurns)
    .values(
      Array.from({ length: 53 }, (_, i) => ({
        id: `turn-${i}`,
        gameId,
        userId: i === 52 ? guest : player,
        scope: 'play:release-1',
        requestId: `request-${i}`,
        message: `Message ${i}`,
        sentAt: '2026-12-15T00:00:00.000Z',
      })),
    )
    .run();
  const first = await (await app.request(path, { headers: asUser(player) })).json();
  expect(first.messages).toHaveLength(50);
  deps.sqlite.prepare('UPDATE game_conversation_turns SET reply = ? WHERE id = ?').run('Updated', 'turn-0');
  const second = await (await app.request(`${path}?after=${first.nextAfter}`, { headers: asUser(player) })).json();
  expect(second.messages.map((message: { id: string }) => message.id)).toEqual(['turn-50', 'turn-51', 'turn-0']);
  expect(second.messages.at(-1)).toMatchObject({ id: 'turn-0', reply: 'Updated' });
  const caughtUp = await (await app.request(`${path}?after=${second.nextAfter}`, { headers: asUser(player) })).json();
  expect(caughtUp.messages).toEqual([]);
});

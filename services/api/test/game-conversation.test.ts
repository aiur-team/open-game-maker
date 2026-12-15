import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import type { GameConversationAdapter } from '../src/game-conversation/adapter.js';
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

it('keeps a refused confirmation in history and clears the refusal when later admitted', async () => {
  const { app, deps, post } = await setup({
    answer: vi.fn().mockResolvedValue({ reply: 'Shall I queue it?', proposal }),
  });
  const sent = await post(editPath, editor, request);
  const turn = await sent.json();
  deps.config.defaultDailyAllowanceConfigured = true;
  deps.config.defaultDailyAllowanceMicroUsd = 1;
  const confirmation = `${path}/${turn.id}/confirm?branch=main`;
  const refused = await post(confirmation, editor, {});
  expect(refused.status).toBe(402);
  const read = await app.request(editPath, { headers: asUser(editor) });
  expect(read.status).toBe(200);
  expect(await read.json()).toMatchObject({
    messages: [{ admissionError: 'allowance_exceeded', jobId: null }],
  });
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);

  deps.config.defaultDailyAllowanceConfigured = false;
  const retried = await post(confirmation, editor, {});
  expect(retried.status).toBe(202);
  expect(await retried.json()).toMatchObject({ admissionError: null, jobId: expect.any(String) });
});

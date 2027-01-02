import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { isAgentRoute } from '../src/app/agent-routes.js';
import { writeLimits } from '../src/energy/store.js';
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

it('asks for a fresh creator sign-in before an editor message, which can start work, but not in play', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  const { deps, post } = await setup({ answer });
  const resolve = deps.registry.principalResolvers[0]!;
  deps.registry.principalResolvers[0] = async (c) => {
    const principal = await resolve(c);
    c.set('agentAuthenticated', false);
    return principal;
  };
  const stale = await post(editPath, editor, request);
  expect(stale.status).toBe(401);
  expect(await stale.json()).toEqual({ error: 'fresh_sign_in_required' });
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toEqual([]);
  expect((await post(path, editor, request)).status).toBe(200);
  expect(answer).toHaveBeenCalledOnce();
  expect(isAgentRoute(path, 'POST')).toBe(false);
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
      slug: 'forest',
      githubOwner: 'example',
      githubRepo: 'forest',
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
  let fail!: (error: Error) => void;
  const answer = vi
    .fn()
    .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
    .mockResolvedValueOnce({ reply: 'Find the silver key.' });
  const { app, post } = await setup({ answer });
  const pending = post(path, editor, request);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  const firstPage = await (await app.request(path, { headers: asUser(editor) })).json();
  const id = firstPage.messages[0].id;
  expect(firstPage.answering).toEqual([id]);
  const readNew = () => app.request(`${path}?after=${firstPage.nextAfter}`, { headers: asUser(editor) });
  expect(await (await readNew()).json()).toMatchObject({ messages: [], answering: [id] });
  const stranger = await app.request(path, { headers: asUser(guest) });
  expect(stranger.status).toBe(200);
  expect(await stranger.json()).toEqual({ messages: [], nextAfter: 0, answering: [], takes: ['context'] });
  fail(new Error('daemon unavailable'));
  expect((await pending).status).toBe(502);
  // A failed answer did not change the row, but an incremental read still reports that it is no longer in flight.
  expect(await (await readNew()).json()).toMatchObject({ messages: [], answering: [] });
  const recovered = await post(path, editor, request);
  expect(recovered.status).toBe(200);
  expect(answer.mock.calls[0]?.[0].turnId).toBe(answer.mock.calls[1]?.[0].turnId);
});

it('fences history and sends to the account the browser expected', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Shall I queue it?' });
  const { app, deps, post } = await setup({ answer });
  const sent = await post(editPath, editor, request);
  expect(sent.status).toBe(200);
  const turn = await sent.json();
  const staleHeaders = { ...asUser(editor), 'x-ogm-expected-user-id': guest };

  const history = await app.request(editPath, { headers: staleHeaders });
  const send = await app.request(editPath, {
    method: 'POST',
    headers: { ...staleHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ ...request, requestId: 'stale-message' }),
  });

  for (const response of [history, send]) {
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

it('starts exactly one job for a change request, with no press, across resends and a history read', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'On it: widening the road.', proposal });
  const { app, deps, post } = await setup({ answer });
  const sent = await post(editPath, editor, request);
  expect(sent.status).toBe(200);
  const turn = await sent.json();
  expect(turn).toMatchObject({ reply: 'On it: widening the road.', proposal, jobId: expect.any(String) });
  const [job] = deps.db.select().from(schema.jobs).all();
  expect(job).toMatchObject({ id: turn.jobId, idempotencyKey: `chat:${turn.id}` });

  // The same message sent again (a retry after a lost response, or a second tab) finds the same job.
  expect(await (await post(editPath, editor, request)).json()).toMatchObject({ jobId: turn.jobId });
  const history = await (await app.request(editPath, { headers: asUser(editor) })).json();
  expect(history.messages).toMatchObject([{ id: turn.id, jobId: turn.jobId }]);
  expect(answer).toHaveBeenCalledOnce();
  // A direct job request cannot take the chat's key either.
  const direct = await post('/api/v1/jobs', editor, {
    ...proposal,
    gameId,
    branchId: 'main',
    start: 'now',
    idempotencyKey: `chat:${turn.id}`,
  });
  expect(direct.status).toBe(403);
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(1);
});

// The worker builds from what was open, not from what the model made of it.
it('gives the job what the editor had open, without its labels, and never a context the model wrote', async () => {
  const context = {
    ...{ v: 1, rev: 412, build: 'b_1', mode: 'edit', panel: 'arena/monsters' },
    play: { canvas: 'arena', runs: 3, won: 0, lost: 3, lostTo: { chief: 3 } },
  } as const;
  const written = { ...proposal, plan: { ...proposal.plan, context: { ...context, rev: 1 } } };
  const { deps, post } = await setup({ answer: vi.fn().mockResolvedValue({ reply: 'On it.', proposal: written }) });
  const names = { chief: 'Goblin Chief' };
  await post(editPath, editor, { ...request, context: { ...context, names } });
  await post(editPath, editor, { ...request, requestId: 'without' });
  const jobs = deps.db.select().from(schema.jobs).all();
  expect(jobs.map(({ plan }) => JSON.parse(plan))).toEqual([{ ...proposal.plan, context }, proposal.plan]);
});

it('starts nothing for a greeting or a question, and nothing on a version other than main', async () => {
  const answer = vi
    .fn()
    .mockResolvedValueOnce({ reply: 'Hello!' })
    .mockResolvedValueOnce({ reply: 'The road is 3 tiles wide.' })
    .mockResolvedValueOnce({ reply: 'On it.', proposal });
  const { deps, post } = await setup({ answer });
  deps.db
    .insert(schema.branches)
    .values({
      id: 'draft-id',
      name: 'draft',
      gitRef: 'draft',
      gameId,
      status: 'active',
      createdBy: editor,
      createdAt: '2026-12-15T00:00:00.000Z',
    })
    .run();
  expect((await (await post(editPath, editor, { requestId: 'hi', message: 'hi' })).json()).jobId).toBeNull();
  const question = await (await post(editPath, editor, { requestId: 'q', message: 'How wide is the road?' })).json();
  expect(question.jobId).toBeNull();
  const draft = await (await post(`${path}?branch=draft-id`, editor, { requestId: 'd', message: 'Widen it' })).json();
  expect(draft).toMatchObject({ proposal: null, jobId: null });
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
});

it('stops only the work this chat started, and a stop answer never starts work', async () => {
  const answer = vi
    .fn()
    .mockResolvedValueOnce({ reply: 'Nothing is running.', stop: true, proposal })
    .mockResolvedValueOnce({ reply: 'On it.', proposal })
    .mockResolvedValueOnce({ reply: 'Stopping it.', stop: true, proposal });
  const { deps, post } = await setup({ answer });
  const idle = await (await post(editPath, editor, { requestId: 'idle', message: 'stop' })).json();
  expect(idle.stopJobId).toBeNull();
  expect(answer.mock.calls[0]?.[0]).not.toHaveProperty('running');
  const started = await (await post(editPath, editor, { requestId: 'go', message: 'Widen the road' })).json();
  const stopped = await (await post(editPath, editor, { requestId: 'stop', message: 'never mind' })).json();
  expect(answer.mock.calls[2]?.[0]).toMatchObject({ running: 'Forest road' });
  expect(stopped).toMatchObject({ stopJobId: started.jobId, jobId: null, proposal: null });
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(1);
});

it('stops older work still running when the newer work finished, and has nothing to stop once all work ends', async () => {
  const answer = vi
    .fn()
    .mockResolvedValueOnce({ reply: 'On it.', proposal })
    .mockResolvedValueOnce({ reply: 'On it too.', proposal: { ...proposal, plan: { ...proposal.plan, title: 'Sky' } } })
    .mockResolvedValue({ reply: 'Stopping it.', stop: true });
  const { deps, post } = await setup({ answer });
  deps.config.creatorJobLimit = 2;
  const older = await (await post(editPath, editor, { requestId: 'a', message: 'Widen the road' })).json();
  const newer = await (await post(editPath, editor, { requestId: 'b', message: 'Blue sky' })).json();
  expect(newer.jobId).toBeTruthy();
  const finish = (id: string) => deps.db.update(schema.jobs).set({ state: 'done' }).where(eq(schema.jobs.id, id)).run();
  finish(newer.jobId);
  const stop = await (await post(editPath, editor, { requestId: 'c', message: 'stop' })).json();
  expect(answer.mock.calls[2]?.[0]).toMatchObject({ running: 'Forest road' });
  expect(stop.stopJobId).toBe(older.jobId);
  finish(older.jobId);
  const idle = await (await post(editPath, editor, { requestId: 'd', message: 'stop' })).json();
  expect(answer.mock.calls[3]?.[0]).not.toHaveProperty('running');
  expect(idle.stopJobId).toBeNull();
});

it('lets a quick "stop" see the work the message just before it is still starting', async () => {
  let finishFirst!: () => void;
  const answer = vi
    .fn()
    .mockImplementationOnce(
      () => new Promise((resolve) => (finishFirst = () => resolve({ reply: 'On it.', proposal }))),
    )
    .mockResolvedValue({ reply: 'Stopping it.', stop: true });
  const { post } = await setup({ answer });
  const change = post(editPath, editor, { requestId: 'go', message: 'Widen the road' });
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  const stop = post(editPath, editor, { requestId: 'stop', message: 'stop' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  finishFirst();
  const started = await (await change).json();
  const stopped = await (await stop).json();
  expect(answer.mock.calls[1]?.[0]).toMatchObject({ running: 'Forest road' });
  expect(stopped.stopJobId).toBe(started.jobId);
});

it('says in the turn when its work could not start for a reason other than a refusal', async () => {
  const { deps, post } = await setup({ answer: vi.fn().mockResolvedValue({ reply: 'On it.', proposal }) });
  deps.db.delete(schema.sizeClasses).run();
  const sent = await (await post(editPath, editor, request)).json();
  expect(sent).toMatchObject({ reply: 'On it.', jobId: null, admissionError: 'start_failed' });
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
});

// Kevin's "remove this limitation" (#3791) was about messages. A started task costs far more, so this limit stays.
it.each([
  ['a maker', undefined],
  ['the instance’s owner', editor],
])('starts at most ten tasks an hour from the chat, also for %s', async (_name, instanceOwnerId) => {
  const { deps, post } = await setup({ answer: vi.fn().mockResolvedValue({ reply: 'On it.', proposal }) });
  Object.assign(deps.config, { instanceOwnerId, creatorJobLimit: 20 });
  const change = async (requestId: string) =>
    (await post(editPath, editor, { requestId, message: 'Widen the road' })).json();
  for (let sent = 1; sent <= 10; sent += 1)
    expect(await change(`change-${sent}`)).toMatchObject({ jobId: expect.any(String), admissionError: null });
  expect(await change('change-11')).toMatchObject({ reply: 'On it.', jobId: null, admissionError: 'rate_limited' });
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(10);
});

it('refuses a change before admission when the game is not provisioned', async () => {
  const { app, deps, post } = await setup({ answer: vi.fn().mockResolvedValue({ reply: 'On it.', proposal }) });
  deps.db.update(schema.games).set({ githubRepo: null }).run();
  const turn = await (await post(editPath, editor, request)).json();
  expect(turn).toMatchObject({ admissionError: 'game_not_ready', jobId: null });
  expect(await (await app.request(editPath, { headers: asUser(editor) })).json()).toMatchObject({ messages: [turn] });
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
});

it('drops an agent proposal in player chat and never falls back to ticket creation when unavailable', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Find the silver key.', proposal });
  const { deps, post } = await setup({ answer });
  const sent = await post(path, editor, request);
  expect(await sent.json()).toMatchObject({ reply: 'Find the silver key.', proposal: null });
  expect((await post(editPath, player, request)).status).toBe(403);
  deps.config.gameConversationEnabled = false;
  expect((await post(path, editor, { ...request, requestId: 'disabled' })).status).toBe(503);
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

it('says an allowance refusal in the turn and does not start that message later', async () => {
  const { app, deps, post } = await setup({
    answer: vi.fn().mockResolvedValue({ reply: 'On it.', proposal }),
  });
  deps.config.defaultDailyAllowanceConfigured = true;
  deps.config.defaultDailyAllowanceMicroUsd = 1;
  const sent = await post(editPath, editor, request);
  expect(sent.status).toBe(200);
  expect(await sent.json()).toMatchObject({ reply: 'On it.', admissionError: 'allowance_exceeded', jobId: null });
  deps.config.defaultDailyAllowanceConfigured = false;
  expect(await (await post(editPath, editor, request)).json()).toMatchObject({ admissionError: 'allowance_exceeded' });
  const history = await (await app.request(editPath, { headers: asUser(editor) })).json();
  expect(history.messages).toMatchObject([{ admissionError: 'allowance_exceeded', jobId: null }]);
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
});

// #5031: the chat could only say "used up", not when it goes on.
it('keeps when a request refused for minerals can start', async () => {
  const { app, deps, post } = await setup({ answer: vi.fn().mockResolvedValue({ reply: 'On it.', proposal }) });
  writeLimits(deps.db, { day: 1, week: null, month: null, voice: null, images: null }, new Date());
  const sent = await (await post(editPath, editor, request)).json();
  expect(sent).toMatchObject({ admissionError: 'energy_limit_reached', jobId: null });
  expect(Date.parse(sent.admissionResetsAt)).toBeGreaterThan(Date.now());
  const { messages } = await (await app.request(editPath, { headers: asUser(editor) })).json();
  expect(messages).toMatchObject([{ admissionResetsAt: sent.admissionResetsAt }]);
});

it('enforces the paid-provider switch before a gameplay conversation dispatch', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  const { app, deps } = await setup({ answer });
  const send = () =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(editor), 'content-type': 'application/json', origin: 'https://games.example.test' },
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
  const pending = post(path, editor, request);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  readOnly = true;
  finish({ reply: 'Private reply' });
  expect((await pending).status).toBe(403);
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toMatchObject([{ reply: null }]);
});

it('returns replies and started work after an incremental history cursor', async () => {
  let finish!: (answer: { reply: string; proposal: typeof proposal }) => void;
  const answer = vi.fn(
    () => new Promise<{ reply: string; proposal: typeof proposal }>((resolve) => (finish = resolve)),
  );
  const { app, post } = await setup({ answer });
  const pending = post(editPath, editor, request);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  const first = await (await app.request(editPath, { headers: asUser(editor) })).json();
  expect(first.messages).toMatchObject([{ reply: null, jobId: null }]);
  expect(first.answering).toEqual([first.messages[0].id]);

  finish({ reply: 'Shall I queue it?', proposal });
  const sent = await pending;
  expect(sent.status).toBe(200);
  const turn = await sent.json();
  const replied = await (await app.request(`${editPath}&after=${first.nextAfter}`, { headers: asUser(editor) })).json();
  expect(replied.messages).toMatchObject([{ id: turn.id, reply: 'Shall I queue it?', proposal, jobId: turn.jobId }]);
  expect(replied.answering).toEqual([]);
  expect(turn.jobId).toEqual(expect.any(String));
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

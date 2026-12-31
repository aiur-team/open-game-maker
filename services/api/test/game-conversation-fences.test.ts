import { mkdir, mkdtemp, readdir, readlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { expect, it, onTestFinished, vi } from 'vitest';

import { configureGameConversation } from '../src/game-conversation/config.js';
import { createHeadlessConversation } from '../src/game-conversation/headless.js';
import { GENERATION, chargeTurn } from '../src/game-conversation/store.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const editor = 'u_52000000-0000-4000-8000-000000000001';
const gameId = 'g_52000000-0000-4000-8000-000000000004';
const editPath = `/api/v1/games/${gameId}/conversation/messages?branch=main`;

async function setup(answer: (...args: never[]) => unknown) {
  const deps = makeDeps();
  deps.gameConversation = { answer: answer as never };
  deps.config.gameConversationEnabled = true;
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
  ]);
  const { app } = await makeApp(deps);
  const send = (requestId: string, message: string, context?: unknown, signal?: AbortSignal) =>
    app.request(editPath, {
      method: 'POST',
      headers: { ...asUser(editor), 'content-type': 'application/json' },
      body: JSON.stringify({ requestId, message, ...(context ? { context } : {}) }),
      ...(signal ? { signal } : {}),
    });
  const read = (after = 0) => app.request(`${editPath}&after=${after}`, { headers: asUser(editor) });
  const upload = () =>
    app.request(editPath.replace('messages', 'uploads'), {
      method: 'POST',
      headers: { ...asUser(editor), 'content-type': 'text/plain' },
      body: 'not a picture',
    });
  return { deps, send, read, upload };
}

it('hands the adapter the thread so far and the editor context, with a deadline', async () => {
  const answer = vi.fn().mockResolvedValueOnce({ reply: 'Hello!' }).mockResolvedValueOnce({ reply: 'Sure.' });
  const { send } = await setup(answer);
  expect((await send('one', 'hi')).status).toBe(200);
  const context = { v: 1, rev: 1, build: 'b_1', mode: 'edit', scene: 'title' };
  expect((await send('two', 'what is new?', context)).status).toBe(200);
  expect(answer.mock.calls[0]![0]).toMatchObject({ recent: [] });
  expect(answer.mock.calls[1]![0]).toMatchObject({
    recent: [{ message: 'hi', reply: 'Hello!' }],
    context,
  });
  expect(answer.mock.calls[1]![0].signal).toBeInstanceOf(AbortSignal);
});

// A daily cap bounds what one account can spend on chat, separate from the hourly request limit.
it('refuses a new turn past the daily cap but still returns answered ones, and charges turns', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Hi.' });
  const { deps, send } = await setup(answer);
  deps.config.gameConversationDailyTurns = 2;
  expect((await send('one', 'a')).status).toBe(200);
  expect((await send('two', 'b')).status).toBe(200);
  const refused = await send('three', 'c');
  expect(refused.status).toBe(429);
  expect(await refused.json()).toMatchObject({ error: 'conversation_daily_limit' });
  expect((await send('one', 'a')).status).toBe(200);
  expect(answer).toHaveBeenCalledTimes(2);

  const [turn] = deps.db.select().from(schema.gameConversationTurns).all();
  chargeTurn(deps.db, turn!.id, 800.4);
  chargeTurn(deps.db, turn!.id, 200);
  expect(deps.db.select().from(schema.gameConversationTurns).all()[0]).toMatchObject({ usageMicroUsd: 1000 });
});

it('says when the daily cap has room again, and stores no message it refused (#3791)', async () => {
  onTestFinished(() => void vi.useRealTimers());
  vi.useFakeTimers({ now: Date.parse('2026-12-23T08:00:00.000Z'), toFake: ['Date'] });
  const answer = vi.fn().mockRejectedValueOnce(new Error('model down')).mockResolvedValue({ reply: 'Hi.' });
  const { deps, send, read } = await setup(answer);
  deps.config.gameConversationDailyTurns = 2;
  expect((await send('old', 'yesterday')).status).toBe(502);
  vi.setSystemTime('2026-12-24T09:00:00.000Z');
  expect((await send('one', 'a')).status).toBe(200);
  vi.setSystemTime('2026-12-24T10:30:00.000Z');
  expect((await send('two', 'b')).status).toBe(200);

  const limit = { error: 'conversation_daily_limit', details: { resetsAt: '2026-12-25T09:00:00.000Z' } };
  expect(await (await send('three', 'c')).json()).toEqual(limit);
  // A message that waits in the chat for its Retry button stays there.
  expect(await (await send('old', 'yesterday')).json()).toEqual(limit);
  const { messages } = (await (await read()).json()) as { messages: { message: string }[] };
  expect(messages.map(({ message }) => message)).toEqual(['yesterday', 'a', 'b']);

  vi.setSystemTime('2026-12-25T09:00:00.001Z');
  expect((await send('three', 'c')).status).toBe(200);
});

it('says when the hourly limits end, for messages and for pictures (#3791)', async () => {
  onTestFinished(() => void vi.useRealTimers());
  vi.useFakeTimers({ now: Date.parse('2026-12-24T09:00:00.000Z'), toFake: ['Date'] });
  const { send, upload } = await setup(vi.fn().mockResolvedValue({ reply: 'Hi.' }));
  for (let sent = 0; sent < 60; sent += 1) expect((await send(`m${sent}`, 'hi')).status).toBe(200);
  // A refused picture counts as well.
  for (let sent = 0; sent < 20; sent += 1) expect((await upload()).status).toBe(415);
  vi.setSystemTime('2026-12-24T09:20:00.000Z');
  const details = { resetsAt: '2026-12-24T10:00:00.000Z' };
  const [message, picture] = [await send('late', 'hi'), await upload()];
  expect([message.status, picture.status]).toEqual([429, 429]);
  expect(await message.json()).toEqual({ error: 'rate_limited', details });
  expect(await picture.json()).toEqual({ error: 'conversation_upload_limit', details });
  vi.setSystemTime('2026-12-24T10:00:00.000Z');
  expect((await send('late', 'hi')).status).toBe(200);
});

it('turns the chats on only for OGM_GAME_CONVERSATION=on and validates the backends', async () => {
  const home = await mkdtemp(join(tmpdir(), 'conversation-home-'));
  vi.stubEnv('HOME', home);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  });
  await mkdir(join(home, '.codex'));
  await writeFile(join(home, '.codex/thread_history_1.sqlite'), '');
  await writeFile(join(home, '.codex/auth.json'), '{}');
  const env = { OGM_GAME_CONVERSATION_BACKENDS: 'claude,codex', OGM_GAME_CONVERSATION_DAILY_TURNS: '50' };
  const off = makeDeps();
  configureGameConversation(off, env);
  expect(off.config.gameConversationEnabled).toBeFalsy();
  expect(off.gameConversation).toBeUndefined();

  const on = makeDeps();
  configureGameConversation(on, { ...env, OGM_GAME_CONVERSATION: 'on' });
  expect(on.config.gameConversationEnabled).toBe(true);
  expect(on.config.gameConversationDailyTurns).toBe(50);
  expect(on.gameConversation).toBeDefined();
  // Codex gets its own home with only a link to the shared login: the shared ~/.codex state made it start in ~105 s.
  const codexHome = join(home, '.local/state/ogm/conversation-codex');
  expect(await readdir(codexHome)).toEqual(['auth.json']);
  expect(await readlink(join(codexHome, 'auth.json'))).toBe(join(home, '.codex/auth.json'));

  expect(() => configureGameConversation(makeDeps(), { ...env, OGM_GAME_CONVERSATION: 'yes' })).toThrow();
  const gpt = { ...env, OGM_GAME_CONVERSATION: 'on', OGM_GAME_CONVERSATION_BACKENDS: 'gpt' };
  expect(() => configureGameConversation(makeDeps(), gpt)).toThrow();
});

// OGM-PROBES: two identical questions in flight answered twice for one stored turn.
it('answers two concurrent identical sends with one model call', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const run = vi.fn(async () => {
    await gate;
    return { text: '{"reply":"Hello!"}' };
  });
  const headless = createHeadlessConversation({
    transports: [{ name: 'fake', run }],
    facts: async () => ({ title: 'Example' }),
    charge: vi.fn(),
    log: vi.fn(),
  });
  const { send } = await setup((input: never) => headless.answer(input));
  const first = send('same', 'hi');
  const second = send('same', 'hi');
  await new Promise((resolve) => setTimeout(resolve, 50));
  release();
  const [a, b] = await Promise.all([first, second]);
  expect([a.status, b.status]).toEqual([200, 200]);
  expect((await a.json()).id).toBe((await b.json()).id);
  expect(run).toHaveBeenCalledOnce();
});

// The public app's proxy drops a request after 26 s, and a phone can lose its connection sooner (#3257).
it('keeps answering after the caller is cut off and saves the reply on the same turn', async () => {
  let finish!: (answer: { reply: string }) => void;
  const answer = vi.fn(
    ({ signal }: { signal: AbortSignal }) =>
      new Promise((resolve, reject) => {
        finish = resolve;
        signal.addEventListener('abort', () => reject(signal.reason));
      }),
  );
  const { send, read } = await setup(answer);
  const caller = new AbortController();
  const sent = send('slow', 'Are you there?', undefined, caller.signal).catch(() => undefined);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  caller.abort();
  const during = await (await read()).json();
  expect(during).toMatchObject({ messages: [{ requestId: 'slow', reply: null }], answering: [during.messages[0].id] });
  finish({ reply: 'Yes, I am.' });
  await sent;
  const after = await (await read()).json();
  expect(after).toMatchObject({ messages: [{ requestId: 'slow', reply: 'Yes, I am.' }], answering: [] });
  expect(answer).toHaveBeenCalledOnce();
});

// After a restart the old process's answer may still be spending: refuse until its claim is stale, then answer once.
it('leaves a turn claimed by another process alone until the claim goes stale', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Hi.' });
  const { deps, send, read } = await setup(answer);
  const before = await send('one', 'hi');
  expect(before.status).toBe(200);
  const turns = schema.gameConversationTurns;
  deps.db
    .insert(turns)
    .values({
      id: 'turn-restart',
      gameId,
      userId: editor,
      scope: 'edit:main',
      requestId: 'restart',
      message: 'again',
      sentAt: new Date().toISOString(),
      answerClaim: `old-generation ${new Date().toISOString()}`,
    })
    .run();
  const refused = await send('restart', 'again');
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ error: 'conversation_turn_in_progress' });
  expect(answer).toHaveBeenCalledOnce();
  const history = await (await read()).json();
  expect(history.answering).toEqual(['turn-restart']);

  // Even without a row update, the history response changes when the foreign claim expires.
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 140_000);
  try {
    expect(await (await read(history.nextAfter)).json()).toMatchObject({ messages: [], answering: [] });
  } finally {
    now.mockRestore();
  }

  const { eq } = await import('drizzle-orm');
  // Past the 135 s lease: the turn before it (up to 60 s) and its own answer (60 s), plus 15 s.
  deps.db
    .update(turns)
    .set({ answerClaim: `old-generation ${new Date(Date.now() - 140_000).toISOString()}` })
    .where(eq(turns.id, 'turn-restart'))
    .run();
  const answered = await send('restart', 'again');
  expect(answered.status).toBe(200);
  expect(answer).toHaveBeenCalledTimes(2);
  const row = deps.db.select().from(turns).where(eq(turns.id, 'turn-restart')).get();
  expect(row?.answerClaim?.startsWith(GENERATION)).toBe(true);
});

// A repeat that lands after the model answered but before the reply is saved must wait for it, not ask again.
it('answers a repeated send once even when the adapter does not share answers', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const answer = vi.fn(async () => {
    await gate;
    return { reply: 'Hello!' };
  });
  const { send } = await setup(answer);
  const first = send('same', 'hi');
  const second = send('same', 'hi');
  await vi.waitFor(() => expect(answer).toHaveBeenCalled());
  release();
  const [a, b] = await Promise.all([first, second]);
  expect([a.status, b.status]).toEqual([200, 200]);
  expect((await b.json()).reply).toBe('Hello!');
  expect(answer).toHaveBeenCalledOnce();
});

// A turn whose answer failed may still have spent, so it counts toward the cap; retrying that same turn still works.
it('counts failed turns toward the daily cap', async () => {
  const answer = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ reply: 'Back again.' });
  const { deps, send } = await setup(answer);
  deps.config.gameConversationDailyTurns = 1;
  expect((await send('one', 'a')).status).toBe(502);
  expect((await send('two', 'b')).status).toBe(429);
  expect((await send('one', 'a')).status).toBe(200);
  expect(answer).toHaveBeenCalledTimes(2);
});

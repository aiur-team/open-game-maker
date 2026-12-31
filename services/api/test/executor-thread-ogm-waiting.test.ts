import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import type { ExecutorQuestion } from '../src/executor-thread/answer.js';
import { SAVED } from '../src/executor-thread/ogm-thread.js';
import { ids, messages, send, setup } from './executor-thread-ogm-fixture.js';
import { asUser, INTERNAL_TOKEN, makeApp } from './helpers.js';

// #3955: a message the model can't answer waits in its thread until the coordinator answers it, with or without an
// inbox file, and the model knows what is being worked on only from the coordinator's dated note.
type App = Awaited<ReturnType<typeof makeApp>>['app'];

const SEND = '/api/v1/me/executor/thread/messages';
const INTERNAL = '/internal/executor-thread';

const internal = (app: App, path: string, method = 'GET', body?: unknown) =>
  app.request(`${INTERNAL}${path}`, {
    method,
    headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function waiting(app: App) {
  const response = await internal(app, '/waiting');
  expect(response.status).toBe(200);
  return ((await response.json()) as { messages: { pos: number; text: string }[] }).messages;
}

async function shownWaiting(app: App) {
  const response = await app.request(`${SEND}?after=999`, { headers: asUser(ids.owner) });
  return ((await response.json()) as { waiting: number[] }).waiting;
}

describe('owner messages waiting for the Executor', () => {
  it('without an inbox, a handed-over message says it is saved and waits until it is answered', async () => {
    const { deps } = setup(async () => ({ reply: 'That is one for the Executor.', handoff: true }), null);
    const { app } = await makeApp(deps);
    await app.request(SEND, send({ text: 'do Blobs first', client_request_id: 'w1' }));
    expect((await messages(app)).at(-1)?.text).toBe(`That is one for the Executor. ${SAVED}`);
    expect(SAVED).not.toContain("couldn't");
    expect(await waiting(app)).toEqual([
      expect.objectContaining({ pos: 1, text: 'do Blobs first', attachments: [], context: null }),
    ]);
    // Listed on every read, also once the message itself is behind the reader's cursor.
    expect(await shownWaiting(app)).toEqual([1]);

    const reply = await internal(app, '/messages', 'POST', { text: 'Blobs is next.', reply_to: 1 });
    expect(reply.status).toBe(201);
    expect((await messages(app, 2)).map(({ role, text }) => [role, text])).toEqual([['executor', 'Blobs is next.']]);
    expect(await waiting(app)).toEqual([]);
    expect(await shownWaiting(app)).toEqual([]);
  });

  it('waits with an inbox too, and an answered chat message never waits', async () => {
    const { deps } = setup(async ({ message }) => ({ reply: 'Hello.', handoff: message === 'build it' }));
    const { app } = await makeApp(deps);
    await app.request(SEND, send({ text: 'hi', client_request_id: 'w2' }));
    await app.request(SEND, send({ text: 'build it', client_request_id: 'w3' }));
    expect((await waiting(app)).map(({ text }) => text)).toEqual(['build it']);
    expect((await messages(app)).at(-1)?.text).toBe('Hello. I passed this on to the Executor.');
  });

  it('a message a restart cut off waits as well', async () => {
    const { deps } = setup(undefined, null);
    deps.db
      .insert(schema.executorMessages)
      .values({ userId: ids.owner, role: 'operator', text: 'still there?', createdAt: new Date().toISOString() })
      .run();
    const { app } = await makeApp(deps);
    await vi.waitFor(async () => expect((await waiting(app)).map(({ text }) => text)).toEqual(['still there?']));
    expect((await messages(app)).at(-1)?.text).toBe(SAVED);
  });

  it('refuses an answer to a message that is not there, and any caller without the internal token', async () => {
    const { deps } = setup(async () => ({ reply: 'Hello.', handoff: false }));
    const { app } = await makeApp(deps);
    await app.request(SEND, send({ text: 'hi', client_request_id: 'w4' }));
    expect((await internal(app, '/messages', 'POST', { text: 'x', reply_to: 99 })).status).toBe(404);
    // Position 2 is a reply, not a message of the owner's.
    expect((await internal(app, '/messages', 'POST', { text: 'x', reply_to: 2 })).status).toBe(404);
    expect(await messages(app)).toHaveLength(2);
    expect((await app.request(`${INTERNAL}/waiting`, { headers: asUser(ids.owner) })).status).toBe(401);
    const status = { method: 'PUT', headers: asUser(ids.owner), body: '{"text":"x"}' };
    expect((await app.request(`${INTERNAL}/status`, status)).status).toBe(401);
  });
});

describe('the note on what is being worked on', () => {
  it('reaches the answering model with the time it was set, and the newest one counts', async () => {
    const asked: ExecutorQuestion['work'][] = [];
    const { deps } = setup(async ({ work }) => {
      asked.push(work);
      return { reply: 'ok', handoff: false };
    });
    const { app } = await makeApp(deps);
    await app.request(SEND, send({ text: 'status?', client_request_id: 'n1' }));
    for (const text of ['Fixing the lobby.', 'Fixing the sound.'])
      expect((await internal(app, '/status', 'PUT', { text })).status).toBe(200);
    await app.request(SEND, send({ text: 'status?', client_request_id: 'n2' }));
    expect(asked[0]).toBeNull();
    expect(asked[1]).toEqual({ text: 'Fixing the sound.', setAt: expect.any(String) });
    expect(Math.abs(Date.now() - Date.parse(asked[1]!.setAt))).toBeLessThan(60_000);
  });
});

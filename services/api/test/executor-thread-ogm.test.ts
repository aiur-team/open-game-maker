import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { stopTarget } from '../src/costs/controls.js';
import { SAVED } from '../src/executor-thread/ogm-thread.js';
import { asUser, INTERNAL_TOKEN, makeApp } from './helpers.js';
import { element, ids, inboxLines, messages, send, setup } from './executor-thread-ogm-fixture.js';

// #3431: with aiur off the pinned chat bar and the Executor thread got `source: off` (and 502s before #3448), so a
// message Kevin sent reached no one. The thread is now the app's own: stored, answered at once, and what needs the
// Executor lands in its inbox file, whose watcher the Executor already runs.

describe('the Executor thread while aiur is off: answers and handoffs', () => {
  it('answers "hi" at once, keeps it across a reload, and hands nothing to the Executor', async () => {
    const { deps, model, inbox } = setup(async (_question, charge) => {
      charge(1200);
      return { reply: 'Hi Kit! What can I do?', handoff: false };
    });
    const { app } = await makeApp(deps);
    const sent = await app.request(
      '/api/v1/me/executor/thread/messages',
      send({ text: 'hi', client_request_id: 'c1' }),
    );
    expect(sent.status).toBe(202);
    expect(await sent.json()).toMatchObject({ message: { role: 'operator', text: 'hi', delivery: 'delivered' } });
    // The web's pull right after the send already shows the reply.
    // The web matches its local send to the listed one by request id, so the operator row carries its position.
    expect((await messages(app)).map(({ role, text, request_id }) => [role, text, request_id])).toEqual([
      ['operator', 'hi', 1],
      ['executor', 'Hi Kit! What can I do?', null],
    ]);
    // A reload is a fresh read of the stored thread.
    const { app: reloaded } = await makeApp(deps);
    expect(await messages(reloaded)).toHaveLength(2);
    expect(model).toHaveBeenCalledOnce();
    expect(inboxLines(inbox)).toEqual([]);
    const reply = deps.db.select().from(schema.executorMessages).all().at(-1);
    expect(reply).toMatchObject({ replyTo: 1, usageMicroUsd: 1200 });
  });

  it('puts a pointed element comment in the Executor inbox and says so, whatever the model thought', async () => {
    const { deps, inbox } = setup(async (question) => {
      expect(question.context).toContain('element GameCard "Blobs"');
      return { reply: 'Got it.', handoff: false };
    });
    const { app } = await makeApp(deps);
    const sent = await app.request(
      '/api/v1/me/executor/thread/messages',
      send({ text: 'make this\nbigger', client_request_id: 'c2', context: { screen: '/games', element } }),
    );
    expect(sent.status).toBe(202);
    const [line] = inboxLines(inbox);
    expect(line).toMatch(
      /^\d{4}-\d\d-\d\dT\d\d:\d\dZ chat 1 make this bigger \[Sent from Open Game Maker: screen \/games, element GameCard "Blobs", viewport 390x844@3x, web build web-abc\]$/u,
    );
    expect((await messages(app)).at(-1)?.text).toBe('Got it. I passed this on to the Executor.');
    expect(deps.db.select().from(schema.executorMessages).all()[0]?.deliveredAt).toBeTruthy();
  });

  it('hands an Executor-only ask to the inbox when the model says so', async () => {
    const { deps, inbox } = setup(async () => ({
      reply: 'I passed this on to the Executor.',
      handoff: true,
    }));
    const { app } = await makeApp(deps);
    await app.request('/api/v1/me/executor/thread/messages', send({ text: 'do Blobs first', client_request_id: 'c3' }));
    expect(inboxLines(inbox)).toEqual([expect.stringMatching(/ chat 1 do Blobs first$/u)]);
  });

  it('without a model, every message goes to the Executor; without an inbox the reply says it is saved', async () => {
    const plain = setup();
    const { app } = await makeApp(plain.deps);
    await app.request('/api/v1/me/executor/thread/messages', send({ text: 'hi', client_request_id: 'c4' }));
    expect(inboxLines(plain.inbox)).toHaveLength(1);
    expect((await messages(app)).at(-1)?.text).toBe('I passed this on to the Executor.');

    const none = setup(undefined, null);
    const { app: unwired } = await makeApp(none.deps);
    await unwired.request('/api/v1/me/executor/thread/messages', send({ text: 'hi', client_request_id: 'c5' }));
    expect((await messages(unwired)).at(-1)?.text).toBe(SAVED);
  });

  it('a repeated send is one message with one answer', async () => {
    const { deps, model } = setup(async () => ({ reply: 'Hello.', handoff: false }));
    const { app } = await makeApp(deps);
    const body = { text: 'hi', client_request_id: 'same' };
    const [first, second] = await Promise.all([
      app.request('/api/v1/me/executor/thread/messages', send(body)),
      app.request('/api/v1/me/executor/thread/messages', send(body)),
    ]);
    expect([first.status, second.status]).toEqual([202, 202]);
    expect(await messages(app)).toHaveLength(2);
    expect(model).toHaveBeenCalledOnce();
  });

  it('a failed answer still reaches the Executor', async () => {
    const { deps, inbox } = setup(async () => {
      throw new Error('backend down');
    });
    const { app } = await makeApp(deps);
    await app.request('/api/v1/me/executor/thread/messages', send({ text: 'status?', client_request_id: 'c6' }));
    expect(inboxLines(inbox)).toHaveLength(1);
    expect((await messages(app)).at(-1)?.text).toBe('I passed this on to the Executor.');
  });
});

describe('the Executor thread while aiur is off: access, Executor replies and media', () => {
  it('only the instance owner may send', async () => {
    const { deps } = setup(async () => ({ reply: 'x', handoff: false }));
    const { app } = await makeApp(deps);
    const response = await app.request(
      '/api/v1/me/executor/thread/messages',
      send({ text: 'hi', client_request_id: 'c7' }, ids.other),
    );
    expect(response.status).toBe(403);
  });

  it("the Executor's reply posts into the same thread with the internal token only", async () => {
    const { deps } = setup(async () => ({ reply: 'Passed on.', handoff: true }));
    const { app } = await makeApp(deps);
    await app.request('/api/v1/me/executor/thread/messages', send({ text: 'ship it', client_request_id: 'c8' }));
    const reply = (headers: Record<string, string>) =>
      app.request('/internal/executor-thread/messages', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'Shipped: #42.', reply_to: 1 }),
      });
    expect((await reply(asUser(ids.owner))).status).toBe(401);
    expect((await reply({ 'x-ogm-internal': INTERNAL_TOKEN })).status).toBe(201);
    const thread = await messages(app, 2);
    expect(thread.map(({ role, text }) => [role, text])).toEqual([['executor', 'Shipped: #42.']]);
  });

  it('serves an uploaded screenshot only once it is in the thread, and goes with the inbox line', async () => {
    const { deps, inbox } = setup(async () => ({ reply: 'Thanks.', handoff: false }));
    const { app } = await makeApp(deps);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const upload = await app.request('/api/v1/me/executor/thread/uploads', {
      method: 'POST',
      headers: { ...asUser(ids.owner), 'content-type': 'image/png' },
      body: png,
    });
    expect(upload.status).toBe(201);
    const { upload_id } = (await upload.json()) as { upload_id: string };
    const url = `/api/v1/me/executor/thread/attachments/${upload_id}`;
    expect((await app.request(url, { headers: asUser(ids.owner) })).status).toBe(404);
    const attachments = [{ upload_id, kind: 'screenshot', mime_type: 'image/png' }];
    const sent = await app.request(
      '/api/v1/me/executor/thread/messages',
      send({ text: 'this one', client_request_id: 'c9', context: { element }, attachments }),
    );
    expect(sent.status).toBe(202);
    const served = await app.request(url, { headers: asUser(ids.owner) });
    expect([served.status, served.headers.get('content-type')]).toEqual([200, 'image/png']);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png);
    expect((await app.request(url, { headers: asUser(ids.other) })).status).toBe(403);
    expect(inboxLines(inbox)[0]).toContain(`[attachments: sha256:${upload_id}]`);
    // An id the API never stored is refused at send.
    const bogus = await app.request(
      '/api/v1/me/executor/thread/messages',
      send({ text: 'x', client_request_id: 'c10', attachments: [{ ...attachments[0], upload_id: 'a'.repeat(64) }] }),
    );
    expect(bogus.status).toBe(400);
  });
});

it('asks no model while an admin has stopped the agents, and hands the message to the Executor (#3721)', async () => {
  const { deps, model, inbox } = setup(async () => ({ reply: 'Hi!', handoff: false }));
  const { app } = await makeApp(deps);
  stopTarget(deps.db, 'agents', { userId: 'u-admin' }, new Date());
  await app.request('/api/v1/me/executor/thread/messages', send({ text: 'hi', client_request_id: 'c1' }));
  expect(model).not.toHaveBeenCalled();
  expect(await messages(app)).toHaveLength(2);
  expect(inboxLines(inbox)).toHaveLength(1);
});

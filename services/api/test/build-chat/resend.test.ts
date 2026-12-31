import { randomUUID } from 'node:crypto';

import { createAiurClient } from '@ogm/aiur-client';
import { describe, expect, it, vi } from 'vitest';

import { listSince } from '../../src/build-chat/store.js';
import { as, chatJob, jobTable, JOB_ID, makeChatApp, OTHER_JOB_ID } from './setup.js';

const json = { 'content-type': 'application/json' };

function recordingAiur() {
  const requests: { url: string; headers: Headers; body: unknown }[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as unknown,
    });
    return new Response(JSON.stringify({ request_id: 'req-1' }), { status: 202, headers: json });
  });
  const client = createAiurClient({ baseUrl: 'http://127.0.0.1:4101', token: 'aiur-token-for-tests' }, fetchImpl);
  return { client, requests };
}

describe('a build chat message with the key of the app', () => {
  const post = (app: Awaited<ReturnType<typeof makeChatApp>>['app'], key: string, text: string, job = JOB_ID) =>
    app.request(`/api/v1/jobs/${job}/chat`, {
      method: 'POST',
      headers: { ...json, ...as('owner'), 'idempotency-key': key },
      body: JSON.stringify({ text }),
    });

  it('stores and delivers a message once that the app sends again', async () => {
    const aiur = recordingAiur();
    const { app, deps } = await makeChatApp(jobTable(chatJob()), aiur.client);
    const key = randomUUID();
    const first = await post(app, key, 'make the door red');
    expect(first.status).toBe(201);
    const message = (await first.json()) as { id: string };
    const again = await post(app, key, 'make the door red');
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(message);

    expect((await post(app, randomUUID(), 'make the door red')).status).toBe(201);
    await vi.waitFor(() => expect(aiur.requests).toHaveLength(2));
    expect(aiur.requests.map(({ body }) => (body as { message_id: string }).message_id)).toContain(message.id);
    expect(listSince(deps.sqlite, JOB_ID, 0)).toHaveLength(2);
  });

  it('takes no key of another chat, and none that is not one', async () => {
    const { app, deps } = await makeChatApp(jobTable(chatJob(), chatJob({ jobId: OTHER_JOB_ID })));
    const key = randomUUID();
    expect((await post(app, key, 'make the door red')).status).toBe(201);
    const elsewhere = await post(app, key, 'make the door red', OTHER_JOB_ID);
    expect(elsewhere.status).toBe(409);
    expect(await elsewhere.text()).not.toContain('door');
    expect((await post(app, 'not a key', 'make the door red')).status).toBe(400);
    expect(listSince(deps.sqlite, OTHER_JOB_ID, 0)).toHaveLength(0);
  });

  it('keeps that a message was spoken, and shows nothing of it on a typed one', async () => {
    const { app } = await makeChatApp(jobTable(chatJob()));
    const say = (body: object) =>
      app.request(`/api/v1/jobs/${JOB_ID}/chat`, {
        method: 'POST',
        headers: { ...json, ...as('owner'), 'idempotency-key': randomUUID() },
        body: JSON.stringify(body),
      });
    const spoken = await say({ text: 'make the door red', spoken: true });
    expect(await spoken.json()).toMatchObject({ text: 'make the door red', spoken: true });
    expect(await (await say({ text: 'and the roof' })).json()).not.toHaveProperty('spoken');
    expect((await say({ text: 'and the wall', spoken: false })).status).toBe(400);

    const read = await app.request(`/api/v1/jobs/${JOB_ID}/chat/messages`, { headers: as('owner') });
    const { messages } = (await read.json()) as { messages: { spoken?: true }[] };
    expect(messages.map((message) => message.spoken)).toEqual([true, undefined]);
  });
});

import { join } from 'node:path';

import { VoiceTokenResponse, VoiceTranscriptResponse } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import type { ThreadMessage } from '../../src/executor-thread/routes.js';
import { activeTargetFor } from '../../src/voice/briefing-push.js';
import { ids } from '../budget/fixture.js';
import { inboxLines } from '../executor-thread-ogm-fixture.js';
import { asUser, demoteToPlayer, makeApp } from '../helpers.js';
import { worked } from './access-fixture.js';

const SECRET = 'voice-internal-secret-for-tests';
const target = { kind: 'executor', game_id: 'core', creator_id: ids.creator } as const;
const callTarget = { ...target, session_id: 'b9d268fe-178c-4c7b-a71e-9ab813479700' };
const turn = { target: callTarget, conversation_id: 'one', turn_id: 'user-1', actor: 'creator', text: 'Hello there' };
const gameTarget = {
  kind: 'edit',
  game_id: ids.game,
  creator_id: ids.creator,
  session_id: 'b9d268fe-178c-4c7b-a71e-9ab813479701',
} as const;

async function setup() {
  const deps = worked();
  const inbox = join(testTempDir('ogm-executor-voice-'), 'inbox.txt');
  Object.assign(deps.config, {
    aiurEnabled: false,
    instanceOwnerId: ids.creator,
    executorInbox: inbox,
    voiceInternalSecret: SECRET,
    voiceTokenSecret: 'ogm-test-secret-0123456789abcdef0123',
    voiceWsUrl: 'wss://voice.example.test/ws/voice',
  });
  deps.registry.coreAiurClient = null;
  const answer = vi.fn(async () => ({ reply: 'Hello! I can hear you.', handoff: false }));
  deps.executorConversation = { answer };
  const { app } = await makeApp(deps);
  const post = (path: string, body: unknown, headers: Record<string, string>) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const token = (body: unknown) => post('/api/v1/voice/token', body, asUser(ids.creator));
  const transcript = (body: unknown = turn) => post('/internal/voice/transcript', body, { 'x-ogm-internal': SECRET });
  const messages = async () => {
    const response = await app.request('/api/v1/me/executor/thread/messages', { headers: asUser(ids.creator) });
    expect(response.status).toBe(200);
    return ((await response.json()) as { messages: ThreadMessage[] }).messages;
  };
  return { app, deps, inbox, answer, post, token, transcript, messages };
}

async function expectToken(response: Response, scope: string, expectedTarget: unknown) {
  expect(response.status).toBe(200);
  const body = VoiceTokenResponse.parse(await response.json());
  const claims = JSON.parse(Buffer.from(body.token.split('.')[1]!, 'base64url').toString('utf8'));
  expect(claims).toMatchObject({ scope, sub: ids.creator, target: expectedTarget });
  expect(new URL(body.url).searchParams.get('mode')).toBe(scope === 'dictate' ? 'dictate' : null);
}

describe('Executor voice authorization with aiur explicitly off (#3258)', () => {
  it('mints owner-only dictation and conversation tokens without affecting game voice', async () => {
    const { post, token } = await setup();
    await expectToken(await token({ target: gameTarget }), 'converse', gameTarget);
    const dictate = (value: unknown, user = ids.creator) =>
      post('/api/v1/voice/dictation-token', { target: value }, asUser(user));
    await expectToken(await dictate(target), 'dictate', target);
    // Dictation returns words to the composer; it never displaces an open voice briefing.
    expect(activeTargetFor(ids.creator)).toEqual(gameTarget);
    await expectToken(await token({ target }), 'converse', target);
    await expectToken(await token({ target: callTarget }), 'converse', callTarget);
    const someoneElse = { ...target, creator_id: ids.other };
    expect((await dictate(someoneElse, ids.other)).status).toBe(403);
    expect((await post('/api/v1/voice/token', { target: someoneElse }, asUser(ids.other))).status).toBe(403);
    expect((await dictate(target, ids.other)).status).toBe(403);
    expect((await dictate({ ...target, creator_id: ids.admin }, ids.admin)).status).toBe(403);
    await expectToken(await dictate(gameTarget), 'dictate', gameTarget);
  });

  it('checks owner access again after the call starts', async () => {
    const { deps, token, transcript, answer } = await setup();
    expect((await token({ target: callTarget })).status).toBe(200);
    expect((await transcript({ ...turn, target: { ...callTarget, creator_id: ids.other } })).status).toBe(403);
    demoteToPlayer(deps, 'c@example.test');
    expect((await transcript()).status).toBe(403);
    expect(answer).not.toHaveBeenCalled();
  });
});

describe('Executor voice transcript delivery with aiur explicitly off (#3258)', () => {
  it('saves one actual caller turn, delivers one receipt and answers in the same journal', async () => {
    const { transcript, token, messages, answer, inbox } = await setup();
    expect((await transcript()).status).toBe(404);
    expect((await token({ target: callTarget })).status).toBe(200);
    expect((await token({ target: callTarget, executor_resume: true })).status).toBe(200);
    const responses = await Promise.all([transcript(), transcript()]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const receipts = await Promise.all(
      responses.map(async (response) => VoiceTranscriptResponse.parse(await response.json())),
    );
    expect(receipts.map(({ inserted }) => inserted).sort()).toEqual([false, true]);
    expect(receipts[0]?.executor_delivery).toEqual(receipts[1]?.executor_delivery);
    const delivery = receipts[0]?.executor_delivery;
    expect(delivery).toMatchObject({
      status: 'delivered',
      message_id: expect.stringMatching(/^ogm-\d+$/u),
      turn_marker: expect.stringMatching(/^[a-f0-9]{16}$/u),
      pointed: false,
    });
    expect(delivery?.message_pos).toBe(delivery?.request_id);
    await vi.waitFor(async () => {
      expect(await messages()).toEqual([
        expect.objectContaining({
          role: 'operator',
          text: turn.text,
          pos: delivery?.message_pos,
          request_id: delivery?.request_id,
        }),
        expect.objectContaining({ role: 'executor', text: 'Hello! I can hear you.' }),
      ]);
    });
    expect(answer).toHaveBeenCalledOnce();
    expect(inboxLines(inbox)).toEqual([]);
    const provider = await transcript({ ...turn, actor: 'agent', text: 'Provider transcript' });
    expect(await provider.json()).toMatchObject({ inserted: false });
    expect(await messages()).toHaveLength(2);
  });

  it('delivers the point and its uploaded crop to the first turn only, including retries', async () => {
    const { app, token, transcript, messages, answer, inbox } = await setup();
    const upload = await app.request('/api/v1/me/executor/thread/uploads', {
      method: 'POST',
      headers: { ...asUser(ids.creator), 'content-type': 'image/png' },
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
    });
    expect(upload.status).toBe(201);
    const { upload_id } = await upload.json();
    const point = {
      context: {
        screen: '/all',
        element: { component: 'GlassButton', label: 'New game', viewport: '390x844@3x', build: 'abc123' },
      },
      attachment: { upload_id, kind: 'screenshot', mime_type: 'image/png' },
    };
    expect((await token({ target: callTarget, executor_point: point })).status).toBe(200);
    const first = await transcript();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ executor_delivery: { pointed: true } });
    expect(await (await transcript()).json()).toMatchObject({ inserted: false });
    const next = await transcript({ ...turn, turn_id: 'user-2', text: 'Thanks' });
    expect(await next.json()).toMatchObject({ executor_delivery: { pointed: false } });
    await vi.waitFor(async () => {
      const rows = await messages();
      expect(rows).toHaveLength(4);
      expect(rows.filter((row) => row.role === 'operator')).toMatchObject([
        { text: turn.text, attachments: [{ id: upload_id, kind: 'image' }] },
        { text: 'Thanks', attachments: [] },
      ]);
      expect(rows.filter((row) => row.role === 'executor').map((row) => row.text)).toEqual([
        'Hello! I can hear you. I passed this on to the Executor.',
        'Hello! I can hear you.',
      ]);
    });
    expect(answer).toHaveBeenCalledTimes(2);
    expect(inboxLines(inbox)).toEqual([expect.stringContaining(`[attachments: sha256:${upload_id}]`)]);
    const url = `/api/v1/me/executor/thread/attachments/${upload_id}`;
    expect((await app.request(url, { headers: asUser(ids.creator) })).status).toBe(200);
    expect((await app.request(url, { headers: asUser(ids.other) })).status).toBe(403);
  });
});

describe('Executor voice crop validation with aiur explicitly off (#3258)', () => {
  it('rejects a pointed attachment that the OGM thread cannot serve', async () => {
    const { token, transcript, answer, messages } = await setup();
    expect(
      (
        await token({
          target: callTarget,
          executor_point: {
            context: {
              screen: '/all',
              element: { component: 'GlassButton', label: 'New game', viewport: '390x844@3x', build: 'abc123' },
            },
            attachment: { upload_id: 'a'.repeat(64), kind: 'screenshot', mime_type: 'image/png' },
          },
        })
      ).status,
    ).toBe(200);
    const response = await transcript();
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_attachment' });
    expect(answer).not.toHaveBeenCalled();
    expect(await messages()).toEqual([]);
  });
});

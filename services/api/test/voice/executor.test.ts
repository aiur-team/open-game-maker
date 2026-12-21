import { AiurHttpError, type AiurClient } from '@ogm/aiur-client';
import { describe, expect, it, vi } from 'vitest';

import { activeTargetFor, buildBriefing } from '../../src/voice/briefing-push.js';
import { ids } from '../budget/fixture.js';
import { asUser, makeApp } from '../helpers.js';
import { worked } from './access-fixture.js';

const SECRET = 'voice-internal-secret-for-tests';
const defaults = { dailyAllowanceMicroUsd: 5_000_000, resetZone: 'America/Los_Angeles' };
const target = { kind: 'executor', game_id: 'core', creator_id: ids.creator } as const;
const callTarget = { ...target, session_id: 'b9d268fe-178c-4c7b-a71e-9ab813479700' };
const point = {
  context: {
    screen: '/admin/ui',
    element: { component: 'GlassButton', label: 'New game', viewport: '390x844@3x', build: 'a1b2c3d' },
  },
  attachment: { upload_id: 'up_crop', kind: 'screenshot', mime_type: 'image/png' },
};
const turn = { target: callTarget, conversation_id: 'one', turn_id: 'user-1', actor: 'creator', text: 'Move this' };
const message = (pos: number, role: 'operator' | 'executor', text: string) => ({
  id: `pos_${pos}`,
  pos,
  role,
  text,
  attachments: [],
});

async function setup({ daemon = true } = {}) {
  const deps = worked();
  Object.assign(deps.config, {
    instanceOwnerId: ids.creator,
    voiceInternalSecret: SECRET,
    voiceTokenSecret: 'ogm-test-secret-0123456789abcdef0123',
    voiceWsUrl: 'wss://voice.example.test/ws/voice',
  });
  const sendExecutorThreadMessage = vi.fn().mockResolvedValue({
    ...message(9, 'operator', 'x'),
    id: 'req_3',
    pos: null,
    request_id: 3,
    delivery: 'queued',
  });
  const executorThreadMessages = vi.fn();
  deps.registry.coreAiurClient = daemon
    ? ({ sendExecutorThreadMessage, executorThreadMessages } as unknown as AiurClient)
    : null;
  const { app } = await makeApp(deps);
  const post = (path: string, body: unknown, headers: Record<string, string>) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const internal = (path: string, body: unknown) => post(path, body, { 'x-ogm-internal': SECRET });
  const token = (body: unknown) => post('/api/v1/voice/token', body, asUser(ids.creator));
  const transcript = (body: unknown = turn) => internal('/internal/voice/transcript', body);
  return { deps, sendExecutorThreadMessage, executorThreadMessages, post, internal, token, transcript };
}

// Kevin, 2026-12-11 (#2490): "close the loop on being able to chat with text, one-way voice, and two-way voice in the
// app". The Executor thread is his alone, so voice to it is too.
describe('voice with the Executor thread (#2490)', () => {
  it('mints voice and dictation tokens only for the instance owner', async () => {
    const { post } = await setup();
    expect((await post('/api/v1/voice/token', { target }, asUser(ids.creator))).status).toBe(200);
    expect((await post('/api/v1/voice/dictation-token', { target }, asUser(ids.creator))).status).toBe(200);
    const other = { ...target, creator_id: ids.other };
    expect((await post('/api/v1/voice/token', { target: other }, asUser(ids.other))).status).toBe(403);
  });

  it('allows dictation independently of the daemon, but needs it for a daemon-backed live call', async () => {
    const { post } = await setup({ daemon: false });
    expect((await post('/api/v1/voice/dictation-token', { target }, asUser(ids.creator))).status).toBe(200);
    expect((await post('/api/v1/voice/token', { target }, asUser(ids.creator))).status).toBe(503);
  });

  it('changes the active briefing target only when an Executor call can start', async () => {
    const { token } = await setup();
    const active = { kind: 'questions', game_id: ids.game, creator_id: ids.creator };
    expect((await token({ target: active })).status).toBe(200);

    expect((await token({ target })).status).toBe(200);
    expect(activeTargetFor(ids.creator)).toEqual(active);
    expect((await token({ target: callTarget, executor_resume: true })).status).toBe(409);
    expect(activeTargetFor(ids.creator)).toEqual(active);

    expect((await token({ target: callTarget })).status).toBe(200);
    expect(activeTargetFor(ids.creator)).toEqual(callTarget);
  });

  it('keeps a draft confirmation from duplicating a real message', async () => {
    const { sendExecutorThreadMessage, internal, token, transcript } = await setup();
    expect((await token({ target: callTarget })).status).toBe(200);
    const { status } = await internal('/internal/voice/instruct', {
      target: callTarget,
      text: turn.text,
      idempotency_key: 'proposed-instruction',
      kind: 'instruct',
    });
    expect(status).toBe(409);
    expect((await transcript()).status).toBe(200);
    expect(sendExecutorThreadMessage).toHaveBeenCalledExactlyOnceWith(
      {
        text: expect.stringMatching(/^Move this\n\n\[Sent from Open Game Maker: two-way voice, turn [a-f0-9]{16}\]$/u),
        client_request_id: expect.any(String),
      },
      expect.any(AbortSignal),
    );
  });

  it('preserves an explicit Executor refusal for the voice host', async () => {
    const { sendExecutorThreadMessage, token, transcript } = await setup();
    expect((await token({ target: callTarget })).status).toBe(200);
    sendExecutorThreadMessage.mockRejectedValueOnce(
      new AiurHttpError(409, 'executor_unavailable', 'The Executor cannot accept the message', 'http://aiur'),
    );
    const response = await transcript();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'executor_unavailable' });
  });

  it('sends point and crop on the first accepted turn with a stable receipt across duplicate callbacks', async () => {
    const { sendExecutorThreadMessage, token, transcript } = await setup();
    expect((await token({ target: callTarget, executor_point: point })).status).toBe(200);
    expect((await token({ target: callTarget, executor_resume: true })).status).toBe(200);
    sendExecutorThreadMessage.mockResolvedValueOnce({ ...message(0, 'operator', 'x'), delivery: 'outcome_unknown' });
    expect((await transcript()).status).toBe(503);
    expect((await transcript({ ...turn, turn_id: 'user-2', text: 'Then this' })).status).toBe(503);
    expect(sendExecutorThreadMessage).toHaveBeenCalledTimes(1);
    const repeated = await Promise.all([transcript(), transcript()]);
    const first = await Promise.all(repeated.map((response) => response.json()));
    const turnMarker = sendExecutorThreadMessage.mock.calls[1]![0].client_request_id.split(':')[2].slice(0, 16);
    const delivery = { status: 'queued', message_id: 'req_3', request_id: 3, turn_marker: turnMarker, pointed: true };
    expect(first).toContainEqual(expect.objectContaining({ inserted: true, executor_delivery: delivery }));
    expect(first).toContainEqual(expect.objectContaining({ inserted: false, executor_delivery: delivery }));
    expect(sendExecutorThreadMessage).toHaveBeenCalledTimes(2);
    expect(sendExecutorThreadMessage.mock.calls[0]![0]).toEqual(sendExecutorThreadMessage.mock.calls[1]![0]);
    expect(sendExecutorThreadMessage.mock.calls[0]![0]).toEqual({
      text: `Move this\n\n[Sent from Open Game Maker: two-way voice, turn ${turnMarker}, screen /admin/ui, element GlassButton "New game", viewport 390x844@3x, web build a1b2c3d]`,
      client_request_id: expect.stringMatching(/^ogm:voice:[a-f0-9]{40}$/u),
      attachments: [point.attachment],
    });

    // A later turn in a reconnect is also delivered, with a different request ID and no old point attachment.
    const next = await transcript({ ...turn, conversation_id: 'two', text: 'Please do the same here' });
    expect(await next.json()).toMatchObject({ executor_delivery: { pointed: false } });
    expect(sendExecutorThreadMessage.mock.calls[2]![0]).not.toHaveProperty('attachments');
    expect(sendExecutorThreadMessage.mock.calls[2]![0].client_request_id).not.toBe(
      sendExecutorThreadMessage.mock.calls[0]![0].client_request_id,
    );
  });

  it('refuses point changes, another owner, an expired call and direct callbacks without a bound session', async () => {
    const { sendExecutorThreadMessage, transcript, post, token } = await setup();
    const tokenBody = { target: callTarget, executor_point: point };
    expect((await token({ target, executor_point: point })).status).toBe(400);
    expect((await token({ target, executor_resume: true })).status).toBe(400);
    expect((await token({ ...tokenBody, executor_resume: true })).status).toBe(400);
    const resume = () => token({ target: callTarget, executor_resume: true });
    expect((await resume()).status).toBe(409);
    expect((await transcript()).status).toBe(404);
    expect((await post('/api/v1/voice/token', tokenBody, asUser(ids.other))).status).toBe(403);
    const now = vi.spyOn(Date, 'now');
    try {
      const start = Date.now();
      now.mockReturnValue(start);
      expect((await token(tokenBody)).status).toBe(200);
      const otherPoint = { ...point, context: { ...point.context, screen: '/other' } };
      expect((await token({ ...tokenBody, executor_point: otherPoint })).status).toBe(409);
      expect((await transcript({ ...turn, target: { ...callTarget, creator_id: ids.other } })).status).toBe(403);
      now.mockReturnValue(start + 300_001);
      expect((await resume()).status).toBe(409);
      expect((await transcript()).status).toBe(404);
      expect(sendExecutorThreadMessage).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it('briefs the transcription provider without forwarding the owner’s existing thread', async () => {
    const { deps, executorThreadMessages } = await setup();
    const brief = await buildBriefing({ db: deps.db, defaults, instanceOwnerId: ids.creator }, target);
    expect(brief).toMatchObject({
      target_key: `executor:${ids.creator}`,
      summary: 'The Executor',
      extra: [{ title: 'Voice relay', text: 'Transcribe the creator. The Executor thread sends the replies.' }],
    });
    expect(executorThreadMessages).not.toHaveBeenCalled();
  });

  it('drops an assistant transcript instead of logging it as the real Executor', async () => {
    const { sendExecutorThreadMessage, token, transcript } = await setup();
    expect((await token({ target: callTarget })).status).toBe(200);
    const response = await transcript({ ...turn, actor: 'agent' });
    expect(await response.json()).toMatchObject({ inserted: false });
    expect(sendExecutorThreadMessage).not.toHaveBeenCalled();
  });
});

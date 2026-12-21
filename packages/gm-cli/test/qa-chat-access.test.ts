import { describe, expect, it, vi } from 'vitest';

import { requireChatAvailable, requireQaChatIdentity } from '../src/qa-chat-access.js';
import { CheckUnavailable } from '../src/qa-executor-access.js';

const origin = 'https://preview.example.test';
const qa = {
  OGM_QA_EMAIL: 'qa-health-maker@example.test',
  OGM_QA_SESSION_COOKIE_NAME: 'session',
  OGM_QA_SESSION_COOKIE: 'test-cookie',
};
const editor = { surface: 'editor', gameId: 'qa-game' } as const;
const me = { user: { id: 'qa-owner', email: qa.OGM_QA_EMAIL }, capability: 'creator' };

const response = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('chat reply availability on shared preview', () => {
  it('checks the main conversation without sending or following a redirect', async () => {
    const request = response({ messages: [] });
    await expect(requireChatAvailable(origin, editor, qa, request)).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledWith(`${origin}/api/v1/games/qa-game/conversation/messages?branch=main`, {
      headers: { cookie: 'session=test-cookie' },
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
  });

  it('reports an explicitly disabled answerer as unavailable', async () => {
    await expect(
      requireChatAvailable(origin, editor, qa, response({ error: 'conversation_unavailable' }, 503)),
    ).rejects.toBeInstanceOf(CheckUnavailable);
  });

  it.each([401, 403, 502, 503])('fails other HTTP %s responses', async (status) => {
    const result = requireChatAvailable(origin, editor, qa, response({ error: 'other' }, status));
    await expect(result).rejects.toThrow(`chat history returned HTTP ${status}`);
    await expect(result).rejects.not.toBeInstanceOf(CheckUnavailable);
  });

  it('fails network errors without exposing the session', async () => {
    const request = vi.fn<typeof fetch>().mockRejectedValue(new Error('test-cookie'));
    const result = requireChatAvailable(origin, editor, qa, request);
    await expect(result).rejects.toThrow('could not reach chat history');
    await expect(result).rejects.not.toThrow('test-cookie');
  });

  it('reports the refused instance-owner Executor path as unavailable', async () => {
    const request = response({ error: 'forbidden' }, 403);
    await expect(requireChatAvailable(origin, { surface: 'executor' }, qa, request)).rejects.toBeInstanceOf(
      CheckUnavailable,
    );
    expect(request).toHaveBeenCalledWith(
      `${origin}/api/v1/me/executor/thread`,
      expect.objectContaining({ redirect: 'error' }),
    );
  });
});

describe('QA game owner identity', () => {
  it('accepts the fixed QA maker that owns the game', async () => {
    const request = response(me);
    await expect(requireQaChatIdentity(origin, 'qa-owner', qa, request)).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledWith(
      `${origin}/api/v1/me`,
      expect.objectContaining({ headers: { cookie: 'session=test-cookie' }, redirect: 'error' }),
    );
  });

  it('refuses a different owner or cookie account before browser writes', async () => {
    await expect(requireQaChatIdentity(origin, 'other-owner', qa, response(me))).rejects.toThrow('QA game owner');
    const other = { ...me, user: { ...me.user, email: 'other@example.test' } };
    await expect(requireQaChatIdentity(origin, 'qa-owner', qa, response(other))).rejects.toThrow('QA game owner');
  });

  it('rejects a non-QA account even when its email and owner ID match', async () => {
    const other = { ...qa, OGM_QA_EMAIL: 'owner@example.test' };
    const request = response({ ...me, user: { ...me.user, email: other.OGM_QA_EMAIL } });
    await expect(requireQaChatIdentity(origin, 'qa-owner', other, request)).rejects.toThrow('QA maker');
    expect(request).not.toHaveBeenCalled();
  });

  it('refuses malformed session identity and an unavailable session', async () => {
    await expect(requireQaChatIdentity(origin, 'qa-owner', qa, response({}))).rejects.toThrow('QA game owner');
    await expect(requireQaChatIdentity(origin, 'qa-owner', qa, response({}, 401))).rejects.toThrow(
      'QA session returned HTTP 401',
    );
  });
});

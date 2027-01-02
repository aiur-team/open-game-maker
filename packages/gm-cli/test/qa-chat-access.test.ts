import { describe, expect, it, vi } from 'vitest';

import {
  closeQaDraft,
  endQaUnfinishedGame,
  latestTerminalJob,
  qaMakerId,
  requireChatAvailable,
  requireQaChatIdentity,
  resolveOpenTask,
} from '../src/qa-chat-access.js';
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

const job = (id: string, over: object = {}) => ({
  id,
  creatorId: 'qa-owner',
  gameId: 'qa-game',
  branchId: 'main',
  state: 'failed',
  aiurIssueNumber: null,
  plan: { title: `Task ${id}` },
  ...over,
});

describe('newest finished task', () => {
  const latest = (jobs: object[]) => latestTerminalJob(origin, 'qa-game', 'qa-owner', qa, response({ jobs }));

  it('takes the newest task that Activity shows as its own card', async () => {
    const jobs = [
      job('j_old'),
      job('j_newest'),
      job('j_running', { state: 'running' }),
      job('j_ticketed', { aiurIssueNumber: 7 }),
      job('j_other_maker', { creatorId: 'someone-else' }),
      job('j_twin_1', { plan: { title: 'Same title' } }),
      job('j_twin_2', { plan: { title: 'Same title' } }),
    ];
    await expect(latest(jobs)).resolves.toBe('j_newest');
  });

  it('is unchecked, not failed, when the QA game has no finished task', async () => {
    await expect(latest([job('j_running', { state: 'running' })])).rejects.toBeInstanceOf(CheckUnavailable);
  });
});

describe('unfinished task', () => {
  const open = (id: string, jobs: object[]) => resolveOpenTask(origin, id, 'qa-owner', qa, response({ jobs }));
  const jobs = [
    job('j_first', { state: 'running' }),
    job('j_newest', { state: 'queued', gameId: 'other-qa-game', aiurIssueNumber: 7 }),
    job('j_other_maker', { state: 'running', creatorId: 'someone-else' }),
  ];

  it('takes the newest one of the QA maker, in whichever of its games it is', async () => {
    await expect(open('latest', jobs)).resolves.toEqual({
      surface: 'ticket',
      gameId: 'other-qa-game',
      openJob: { id: 'j_newest', title: 'Task j_newest' },
    });
    await expect(open('j_first', jobs)).resolves.toMatchObject({ openJob: { id: 'j_first' } });
  });

  it('never opens the task of another maker', async () => {
    await expect(open('j_other_maker', jobs)).rejects.toThrow('must be an unfinished job of the QA maker');
  });

  it('is unchecked, not failed, when there is none', async () => {
    await expect(open('latest', [])).rejects.toBeInstanceOf(CheckUnavailable);
  });

  it('is unchecked while game chat answering is off, without opening its stream', async () => {
    const request = response({ error: 'conversation_unavailable' }, 503);
    const target = { surface: 'ticket', gameId: 'qa-game', openJob: { id: 'j_1', title: 'Trail' } } as const;
    await expect(requireChatAvailable(origin, target, qa, request)).rejects.toBeInstanceOf(CheckUnavailable);
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      `${origin}/api/v1/games/qa-game/conversation/messages?branch=main`,
    ]);
  });
});

it('ends the New Game an earlier check left, and reports when it could not', async () => {
  const request = response({ error: 'forbidden' }, 403);
  await expect(endQaUnfinishedGame(origin, 'u_qa', qa, request)).rejects.toThrow('returned HTTP 403');
  expect(request).toHaveBeenCalledWith(
    `${origin}/api/v1/new-game/unfinished`,
    expect.objectContaining({
      method: 'DELETE',
      headers: { cookie: 'session=test-cookie', 'x-ogm-expected-user-id': 'u_qa' },
      redirect: 'error',
    }),
  );
});

it('reports a New Game draft it could not close', async () => {
  const request = response({ error: 'draft_already_finished' }, 409);
  await expect(closeQaDraft(origin, 'd_1', qa, request)).rejects.toThrow('returned HTTP 409');
  expect(request).toHaveBeenCalledWith(
    `${origin}/api/v1/game-drafts/d_1/abandon`,
    expect.objectContaining({ method: 'POST', headers: { cookie: 'session=test-cookie' }, redirect: 'error' }),
  );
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

it('names the QA maker only for its own session', async () => {
  const user = { id: 'u_qa', email: qa.OGM_QA_EMAIL };
  await expect(qaMakerId(origin, qa, response({ user, capability: 'creator' }))).resolves.toBe('u_qa');
  const other = { user: { id: 'u_other', email: 'someone@example.test' }, capability: 'creator' };
  await expect(qaMakerId(origin, qa, response(other))).rejects.toThrow('does not match');
});

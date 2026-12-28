import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { buildChatJob } from './test-fixtures';
import { useGameConversation, type GameConversationTurn } from './useGameConversation';

const scope = { gameId: 'game', branchId: 'main', viewerId: 'creator' };
const at = '2026-12-21T12:00:00.000Z';
const unanswered: GameConversationTurn = {
  seq: 1,
  id: 'turn-1',
  requestId: 'message-1',
  message: 'What is this game?',
  sentAt: at,
  reply: null,
  repliedAt: null,
  proposal: null,
  jobId: null,
  admissionError: null,
  stopJobId: null,
  attachments: [],
};
const answered = { ...unanswered, seq: 2, reply: 'A forest game.', repliedAt: at };

type Page = { messages: GameConversationTurn[]; nextAfter: number; answering: string[] };

/** The server's thread, and a POST that ends however `send` says. */
function chat(send: () => Response) {
  const server: { page: Page; readable: boolean } = {
    page: { messages: [], nextAfter: 0, answering: [] },
    readable: true,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === 'POST') return send();
      if (!server.readable) throw new TypeError('offline');
      const after = Number(new URL(String(url), 'http://app').searchParams.get('after'));
      const { messages, nextAfter, answering } = server.page;
      const body = after < nextAfter ? { messages, nextAfter, answering } : { messages: [], nextAfter, answering };
      return Response.json(body, { headers: { 'x-ogm-user-id': scope.viewerId } });
    }),
  );
  const shown: (string | undefined)[] = [];
  const { result } = renderHook(() => {
    const conversation = useGameConversation(scope);
    const [turn] = conversation.turns;
    if (turn) shown.push(turn.reply ? 'reply' : turn.delivery);
    return conversation;
  });
  return { server, result, shown };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// The public app's proxy drops a request after 26 s, but the agent goes on and the reply is saved on the same turn.
it('keeps a cut message on "answering" until its reply comes, without calling it lost', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { server, result, shown } = chat(() => {
    server.page = { messages: [unanswered], nextAfter: 1, answering: ['turn-1'] };
    return new Response('', { status: 504 });
  });
  await act(async () => {});
  await act(() => result.current.send(unanswered.message, 'message-1'));
  expect(result.current.turns).toEqual([expect.objectContaining({ id: 'turn-1', delivery: 'sending' })]);

  server.page = { messages: [answered], nextAfter: 2, answering: [] };
  await act(async () => vi.advanceTimersByTimeAsync(2_000));
  expect(result.current.turns).toEqual([answered]);
  expect(new Set(shown)).toEqual(new Set(['sending', 'reply']));
});

it.each([
  ['never reached the agent', true],
  ['cannot be checked', false],
])('offers a retry for a message that %s', async (_case, readable) => {
  const { server, result } = chat(() => {
    server.readable = readable;
    return new Response('', { status: 504 });
  });
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(() => expect(result.current.send(unanswered.message, 'message-1')).rejects.toThrow());
  expect(result.current.turns).toEqual([expect.objectContaining({ id: 'message-1', delivery: 'failed' })]);
});

it('says why a change is not started at a limit, though its reply is there, until the next try', async () => {
  const proposal = { kind: 'feature', complexity: 2, plan: buildChatJob().plan } as const;
  const outcomes = [Response.json({ error: 'rate_limited' }, { status: 429 }), new Response(null, { status: 504 })];
  const { server, result } = chat(() => outcomes.shift()!);
  await waitFor(() => expect(result.current.loading).toBe(false));
  server.page = { messages: [{ ...answered, proposal }], nextAfter: 2, answering: [] };
  await act(() => result.current.reload());
  await act(() => expect(result.current.send(answered.message, 'message-1')).rejects.toThrow());
  expect(result.current.turns).toEqual([
    expect.objectContaining({ reply: answered.reply, limit: 'Message limit reached. Try again later.' }),
  ]);
  await act(() => result.current.send(answered.message, 'message-1'));
  expect(result.current.turns[0]).not.toHaveProperty('limit', expect.anything());
});

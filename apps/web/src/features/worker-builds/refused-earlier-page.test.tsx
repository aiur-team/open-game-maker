import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useTicketConversationData } from './useTicketConversationData';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

type Answer = () => Response | Promise<Response>;
const says = (status: number, error: string) => () => Response.json({ error }, { status });
const lost = () => {
  throw new TypeError('Failed to fetch');
};
const line = (n: number) => ({ id: `log:${n}`, at: `2026-12-18T10:0${n}:00.000Z`, text: `Line ${n}` });
const newest = (n: number, older?: string) => () =>
  Response.json({ messages: [line(n)], older, workerUnavailable: false });

let answers: Record<string, Answer>;
let client: QueryClient;
beforeEach(() => {
  client = new QueryClient();
  answers = { one: newest(3, 'b'), two: newest(7) };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const [, game, query] = /games\/(\w+)\/tickets\/12\/conversation(.*)$/u.exec(String(url)) ?? [];
      return game ? answers[game + query]!() : Response.json({});
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)));
async function open() {
  const view = renderHook(
    ({ gameId }) => useTicketConversationData({ gameId, ticket: '12', title: 'Doors' }, 'owner'),
    {
      initialProps: { gameId: 'one' },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(view.result.current.messages).toHaveLength(1));
  return {
    shown: () => {
      const { messages, failed, composer, canReadReviews } = view.result.current;
      return { lines: messages.map(({ text }) => text), failed, writes: Boolean(composer), canReadReviews };
    },
    loadOlder: () => act(() => view.result.current.history.loadOlder()),
    startOlder: () => view.result.current.history.loadOlder(),
    switchTo: (gameId: string) => view.rerender({ gameId }),
    async poll() {
      await settle();
      await act(async () => void (await client.refetchQueries({ queryKey: ['ticket-conversation'] })));
      await settle();
    },
  };
}
const openChat = (...lines: string[]) => ({ lines, failed: false, writes: true, canReadReviews: true });
const hidden = { lines: [], failed: true, writes: false, canReadReviews: false };

// The lines stayed on screen until the next poll of the newest page (#4798).
it.each([401, 403, 404])('hides the chat at once when an earlier page is refused (%i)', async (status) => {
  answers['one?before=b'] = says(status, 'forbidden');
  const chat = await open();
  await chat.loadOlder();
  expect(chat.shown()).toEqual(hidden);
  answers.one = lost;
  await chat.poll();
  expect(chat.shown()).toEqual(hidden);
  answers.one = newest(3, 'b');
  await chat.poll();
  expect(chat.shown()).toEqual(openChat('Line 3'));
});

it('hides the chat when a page that fills a gap is refused', async () => {
  const chat = await open();
  answers.one = newest(6, 'gap');
  answers['one?before=gap'] = says(403, 'forbidden');
  await chat.poll();
  expect(chat.shown()).toEqual(hidden);
});

it.each<[string, Answer]>([
  ['the connection is lost', lost],
  ['the server fails', says(503, 'ticket_scope_unavailable')],
  ['the sign-in has to be confirmed', says(401, 'fresh_sign_in_required')],
])('keeps the chat while %s during an earlier page', async (_what, answer) => {
  answers['one?before=b'] = answer;
  const chat = await open();
  await chat.loadOlder();
  expect(chat.shown()).toEqual(openChat('Line 3'));
});

it('does not hide the next chat when the refusal arrives after switching', async () => {
  let send!: (response: Response) => void;
  answers['one?before=b'] = () => new Promise((resolve) => (send = resolve));
  const chat = await open();
  let reading!: Promise<void>;
  act(() => void (reading = chat.startOlder()));
  await settle();
  chat.switchTo('two');
  await waitFor(() => expect(chat.shown().lines).toEqual(['Line 7']));
  send(says(403, 'forbidden')());
  await act(() => reading);
  expect(chat.shown()).toEqual(openChat('Line 7'));
});

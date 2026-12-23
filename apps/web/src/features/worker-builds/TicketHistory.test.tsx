import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TicketConversation } from './TicketConversation';
import { useTicketHistory, type TicketConversationPage } from './useTicketHistory';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// #3518: a task's chat is the worker's whole story, read a page at a time from the newest.
const line = (n: number, kind?: 'step') => ({
  id: `log:${n}`,
  at: `2026-12-18T10:${String(n).padStart(2, '0')}:00.000Z`,
  text: kind ? `Step ${n}` : `Message ${n}`,
  ...(kind ? { kind } : {}),
});
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

it('shows steps as done steps and loads earlier lines when the reader scrolls to the top', async () => {
  const fetcher = vi.fn(async (url: RequestInfo | URL) => {
    if (String(url).includes('/auth/get-session')) return json(null);
    return json(
      String(url).includes('before=page-1')
        ? { messages: [line(1, 'step'), line(2)], workerUnavailable: false }
        : { messages: [line(3, 'step'), line(4)], older: 'page-1', workerUnavailable: false },
    );
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'game', ticket: '12', title: 'Build' }} onClose={() => {}} />
    </QueryClientProvider>,
  );
  const step = await screen.findByText('Step 3', undefined, { timeout: 30000 });
  expect(step.closest('.ogm-glass-chat-step')).not.toBeNull();
  expect(screen.getByText('Message 4').closest('.ogm-glass-message')).not.toBeNull();
  // In a test document the lines never fill the view, so the log asks for older lines on its own; a scroll to the
  // top asks the same way on a phone.
  fireEvent.scroll(screen.getByRole('log'), { target: { scrollTop: 0 } });
  await screen.findByText('Message 2', undefined, { timeout: 30000 });
  const texts = [...screen.getByRole('log').querySelectorAll('.ogm-glass-chat-step, .ogm-glass-message')].map(
    (node) => node.textContent,
  );
  expect(texts).toEqual(['Step 1', 'Message 2', 'Step 3', 'Message 4']);
  expect(fetcher.mock.calls.filter(([url]) => String(url).includes('before=page-1'))).toHaveLength(1);
});

it('merges each poll by id and reads back a gap when more arrived than one page', async () => {
  const fetcher = vi.fn(async (url: RequestInfo | URL) => {
    expect(String(url)).toBe('/api/v1/games/game/tickets/12/conversation?before=gap');
    return json({ messages: [line(4), line(5), line(6)], older: 'older-than-4', workerUnavailable: false });
  });
  vi.stubGlobal('fetch', fetcher);
  const path = '/games/game/tickets/12/conversation';
  const first: TicketConversationPage = {
    messages: [line(3), { ...line(4), text: 'Pending', pending: true } as never],
    older: 'page-1',
    workerUnavailable: false,
  };
  const { result, rerender } = renderHook(({ latest }) => useTicketHistory(path, latest), {
    initialProps: { latest: first },
  });
  expect(result.current.messages.map(({ text }) => text)).toEqual(['Message 3', 'Pending']);
  expect(result.current.hasOlder).toBe(true);
  // The pending line was sent (same id), and lines 5–6 fell between polls: they are read back, never repeated.
  rerender({ latest: { messages: [line(7), line(8)], older: 'gap', workerUnavailable: false } });
  rerender({ latest: { messages: [line(4), line(7), line(8)], older: 'gap2', workerUnavailable: false } });
  await waitFor(() => expect(result.current.messages).toHaveLength(6));
  expect(result.current.messages.map(({ text }) => text)).toEqual([
    'Message 3',
    'Message 4',
    'Message 5',
    'Message 6',
    'Message 7',
    'Message 8',
  ]);
  // The cursor for scrolling back stays at the oldest line shown, not the gap's.
  expect(result.current.hasOlder).toBe(true);
});

it('shows a route without ids whole, and starts over for another ticket', () => {
  const legacy = { messages: [{ text: 'Old shape' }], workerUnavailable: false };
  const { result, rerender } = renderHook(({ path, latest }) => useTicketHistory(path, latest), {
    initialProps: { path: '/core/tickets/1/conversation', latest: legacy as TicketConversationPage },
  });
  expect(result.current.messages).toEqual([{ text: 'Old shape' }]);
  expect(result.current.hasOlder).toBe(false);
  rerender({ path: '/games/game/tickets/2/conversation', latest: { messages: [line(1)], workerUnavailable: false } });
  rerender({ path: '/games/game/tickets/3/conversation', latest: { messages: [line(9)], workerUnavailable: false } });
  expect(result.current.messages.map(({ text }) => text)).toEqual(['Message 9']);
  rerender({
    path: '/games/game/tickets/4/conversation',
    latest: { messages: [line(5)], older: 'page-4', workerUnavailable: false },
  });
  expect(result.current.messages.map(({ text }) => text)).toEqual(['Message 5']);
  expect(result.current.hasOlder).toBe(true);
});

it('shows the first page in the render that brings it', () => {
  const seen: string[] = [];
  const { rerender } = renderHook(
    ({ latest }: { latest?: TicketConversationPage }) => {
      const { messages, hasOlder } = useTicketHistory('/games/game/tickets/12/conversation', latest);
      seen.push(`${messages.map(({ text }) => text).join()} ${hasOlder}`);
    },
    { initialProps: {} },
  );
  rerender({ latest: { messages: [line(1), line(2)], older: 'page-1', workerUnavailable: false } });
  // An empty list in between would say "No messages yet." about a chat that has some.
  expect(new Set(seen.slice(1))).toEqual(new Set(['Message 1,Message 2 true']));
});

it('waits before reading an earlier page again after a failed read', async () => {
  const fetcher = vi.fn(async () => new Response('', { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  const latest = { messages: [line(3)], older: 'page-1', workerUnavailable: false };
  const { result } = renderHook(() => useTicketHistory('/games/game/tickets/12/conversation', latest));
  await result.current.loadOlder();
  await result.current.loadOlder();
  await result.current.loadOlder();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(result.current.hasOlder).toBe(true);
});

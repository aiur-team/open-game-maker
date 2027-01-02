import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useTicketHistory, type TicketConversationPage } from './useTicketHistory';

// #5144: a line the server takes back leaves the open conversation, and a partial answer takes nothing off.
const line = (n: number) => ({
  id: `log:${n}`,
  at: `2026-12-18T10:${String(n).padStart(2, '0')}:00.000Z`,
  text: `Message ${n}`,
});
const page = (numbers: number[], older?: string, workerUnavailable = false): TicketConversationPage => ({
  messages: numbers.map(line),
  ...(older && { older }),
  workerUnavailable,
});
const open = (first: TicketConversationPage) => {
  const view = renderHook(({ latest }) => useTicketHistory('/games/game/tickets/12/conversation', latest), {
    initialProps: { latest: first },
  });
  const shown = () => view.result.current.messages.map(({ id }) => Number(id!.slice(4)));
  return { ...view, shown };
};
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('takes off a line that the newest page no longer has, and keeps the older ones', () => {
  const { shown, rerender } = open(page([3, 4, 5], 'page-1'));
  rerender({ latest: page([4, 5, 6], 'page-2') });
  expect(shown()).toEqual([3, 4, 5, 6]);
  rerender({ latest: page([4, 6, 7], 'page-2') });
  expect(shown()).toEqual([3, 4, 6, 7]);
});

it('takes off the oldest line once the newest page is the whole conversation', () => {
  const { shown, rerender, result } = open(page([1, 2, 3]));
  rerender({ latest: page([2, 3, 4], 'page-1') });
  expect(shown()).toEqual([1, 2, 3, 4]);
  rerender({ latest: page([2, 3, 4]) });
  expect(shown()).toEqual([2, 3, 4]);
  expect(result.current.hasOlder).toBe(false);
});

it('takes nothing off for an answer without the worker’s part', () => {
  const { shown, rerender } = open(page([1, 2, 3]));
  rerender({ latest: page([3], undefined, true) });
  expect(shown()).toEqual([1, 2, 3]);
});

it('reads the shown earlier lines again within a minute, and only when there are some', async () => {
  let earlier = page([1, 3], undefined, true);
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    return Response.json(earlier);
  });
  const { shown, rerender } = open(page([2, 3, 4], 'page-1'));
  await pass(60_000);
  expect(urls).toEqual([]);
  rerender({ latest: page([4, 5, 6], 'page-2') });
  await pass(60_000);
  expect(urls).toEqual(['/api/v1/games/game/tickets/12/conversation?before=page-2&limit=200']);
  expect(shown()).toEqual([2, 3, 4, 5, 6]);
  earlier = page([1, 3]);
  await pass(60_000);
  /* Line 1 was never shown: it comes with its own page. */
  expect(shown()).toEqual([3, 4, 5, 6]);
});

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

/** A reader with lines 2 and 3 before the newest page, and the server's answers to the reads after it. */
function scrolled(answer: () => TicketConversationPage | Promise<TicketConversationPage>) {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    return Response.json(await answer());
  });
  const view = open(page([2, 3, 4], 'page-1'));
  return { ...view, urls, scroll: () => view.rerender({ latest: page([4, 5, 6], 'page-2') }) };
}

it('reads earlier lines again within a minute, and only when some are shown', async () => {
  let answer = page([1, 3, 4, 5, 6], undefined, true);
  const { shown, scroll, urls } = scrolled(() => answer);
  await pass(60_000);
  expect(urls).toEqual([]);
  scroll();
  await pass(60_000);
  expect(urls).toEqual(['/api/v1/games/game/tickets/12/conversation?limit=200']);
  expect(shown()).toEqual([2, 3, 4, 5, 6]);
  answer = page([1, 3, 4, 5, 6]);
  await pass(60_000);
  /* Line 1 was never shown: it comes with its own page. */
  expect(shown()).toEqual([3, 4, 5, 6]);
});

it('reads back over several pages', async () => {
  const answers = [page([5, 6], 'a'), page([3, 4], 'b'), page([1])];
  const { shown, scroll, urls } = scrolled(() => answers.shift()!);
  scroll();
  await pass(50_000);
  expect(urls.map((url) => url.split('?')[1])).toEqual(['limit=200', 'limit=200&before=a', 'limit=200&before=b']);
  expect(shown()).toEqual([3, 4, 5, 6]);
});

it('keeps an edited line that moved to the newest page while the earlier ones were read', async () => {
  const moved = { ...line(2), at: line(7).at };
  let reply: (answer: TicketConversationPage) => void = () => {};
  const { shown, scroll, rerender, urls } = scrolled(() => new Promise((resolve) => (reply = resolve)));
  scroll();
  await pass(45_000);
  rerender({ latest: { ...page([5, 6], 'page-3'), messages: [line(5), line(6), moved] } });
  reply(page([3, 4, 5, 6]));
  await pass(10);
  expect(shown()).toEqual([3, 4, 5, 6, 2]);
  /* That answer was older than the poll, so the lines are read once more at once. */
  expect(urls).toHaveLength(2);
  reply({ ...page([]), messages: [line(4), line(5), line(6), moved] });
  await pass(10);
  expect(shown()).toEqual([4, 5, 6, 2]);
});

it('reaches the older lines again after one answer that was too short', () => {
  const { shown, rerender, result } = open(page([3, 4], 'page-1'));
  rerender({ latest: page([4]) });
  expect(shown()).toEqual([4]);
  expect(result.current.hasOlder).toBe(false);
  rerender({ latest: page([3, 4], 'page-1') });
  expect(shown()).toEqual([3, 4]);
  expect(result.current.hasOlder).toBe(true);
});

it('reaches the older lines after a first answer without the worker’s part', () => {
  const { shown, rerender, result } = open(page([1, 5], undefined, true));
  rerender({ latest: page([4, 5, 6], 'page-1') });
  expect(shown()).toEqual([1, 4, 5, 6]);
  expect(result.current.hasOlder).toBe(true);
});

it('shows a valid line that comes after a taken-back one and a gap, also when the task is opened again', async () => {
  let latest = page([3, 4, 5], 'page-1');
  /* Line 5 is taken back, and more lines arrive than one page holds: 6 and 7 are in neither poll. */
  vi.stubGlobal('fetch', async (url: string) =>
    Response.json(url.includes('limit=') ? page([3, 4, 6, 7, 8, 9, 10]) : page([4, 6, 7], 'page-2')),
  );
  const { shown, rerender, unmount } = open(latest);
  latest = page([8, 9, 10], 'page-3');
  rerender({ latest });
  await pass(10);
  expect(shown()).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  await pass(45_000);
  expect(shown()).toEqual([3, 4, 6, 7, 8, 9, 10]);
  unmount();
  const again = open(latest);
  await act(() => again.result.current.loadOlder());
  expect(again.shown()).toEqual([4, 6, 7, 8, 9, 10]);
});

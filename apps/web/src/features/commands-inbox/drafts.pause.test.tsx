import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { GameCommand } from '@ogm/contracts';

import { resetReviewDrafts } from './drafts';
import { ReviewDeck } from './ReviewDeck';

// #4925: a note is saved after a pause in typing and on leaving, a vote at once.
const command = {
  ...{ command_id: 'cp_1', decision_id: 'd_1', version: 1, ticket: '42', repo: 'example/game', question: 'Which one?' },
  ...{ kind: 'choice', blocking: false, opened_at: '2026-12-31T00:00:00.000Z', review_number: 1 },
  options: [
    { id: 'red', label: 'Red' },
    { id: 'blue', label: 'Blue' },
  ],
} as unknown as GameCommand;

let puts: { note?: string; keepalive?: boolean }[] = [];
/** Answers the saves that wait, oldest first; without it each is answered at once. */
let held: ((status: number) => void)[] | undefined;
beforeEach(() => {
  puts = [];
  held = undefined;
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'PUT') return Response.json({ drafts: [] });
    const { deck } = JSON.parse(String(init.body)) as { deck: { note?: string } };
    puts.push({ note: deck.note, ...(init.keepalive && { keepalive: true }) });
    if (!held) return new Response(null, { status: 204 });
    return new Promise<Response>((resolve, reject) => {
      held!.push((status) => resolve(new Response(null, { status })));
      init.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
    });
  });
});
afterEach(() => {
  cleanup();
  resetReviewDrafts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open() {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewDeck gameId="g_1" command={command} />
    </QueryClientProvider>,
  );
  const note = await screen.findByLabelText('Review note');
  vi.useFakeTimers();
  const type = (words: string) => {
    for (let end = 1; end <= words.length; end += 1) fireEvent.change(note, { target: { value: words.slice(0, end) } });
  };
  return { ...view, type };
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it('saves a whole sentence once, after a pause', async () => {
  const { type } = await open();
  type('The blue one is calmer');
  await pass(499);
  expect(puts).toEqual([]);
  await pass(1);
  expect(puts).toEqual([{ note: 'The blue one is calmer' }]);
});

it('saves at once when the page goes, and when the card closes', async () => {
  const { type, unmount } = await open();
  type('Blue');
  act(() => void window.dispatchEvent(new Event('pagehide')));
  await pass(0);
  expect(puts).toEqual([{ note: 'Blue', keepalive: true }]);
  type('Blue, please');
  unmount();
  await pass(0);
  expect(puts.at(-1)).toEqual({ note: 'Blue, please', keepalive: true });
  await pass(1_000);
  expect(puts).toHaveLength(2);
});

it('saves a vote at once, with the words typed just before it', async () => {
  const { type } = await open();
  type('Calm');
  fireEvent.click(screen.getByRole('button', { name: 'B, thumbs up' }));
  await pass(0);
  expect(puts).toEqual([{ note: 'Calm' }]);
  await pass(1_000);
  expect(puts).toHaveLength(1);
});

it('sends the newest words on leaving, and nothing older after them', async () => {
  const { type } = await open();
  held = [];
  type('one');
  await pass(500);
  type('one two');
  await pass(500);
  expect(puts.map(({ note }) => note)).toEqual(['one']);
  type('one two three');
  act(() => void window.dispatchEvent(new Event('pagehide')));
  for (const answer of held) answer(204);
  await pass(1_000);
  expect(puts.map(({ note }) => note)).toEqual(['one', 'one two three']);
});

it('saves the newest words once the save before them is done', async () => {
  const { type } = await open();
  held = [];
  type('one');
  await pass(500);
  type('one two');
  await pass(500);
  type('one two three');
  await pass(500);
  held[0]!(204);
  await pass(0);
  expect(puts.map(({ note }) => note)).toEqual(['one', 'one two three']);
});

it('tries a failed save again on leaving', async () => {
  const { type } = await open();
  held = [];
  type('one');
  await pass(500);
  held[0]!(503);
  await pass(1_000);
  expect(puts).toHaveLength(1);
  act(() => void window.dispatchEvent(new Event('pagehide')));
  expect(puts.at(-1)).toEqual({ note: 'one', keepalive: true });
});

it('saves a note still being typed when the review is sent', async () => {
  const { type } = await open();
  type('Send this');
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await pass(0);
  expect(puts).toEqual([{ note: 'Send this' }]);
});

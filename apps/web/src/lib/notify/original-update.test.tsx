import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useNotificationFeed } from './feed';
import { setUpdateOwner } from './slice';
import { Toasts } from './Toasts';

class FakeEventSource extends EventTarget {
  static CLOSED = 2;
  static last: FakeEventSource;
  readyState = 0;
  onopen: (() => void) | null = null;
  close() {}
  constructor() {
    super();
    FakeEventSource.last = this;
  }
}

let game = 0;
let unread: object[] = [];
let accepts = true;
const posts: [string, unknown][] = [];

const notice = (digit: string, more: object = {}) => ({
  id: `n_${digit}`,
  kind: 'upstream.update',
  title: 'Original updated: Lantern',
  body: `3 new commits, 1111111 → ${digit.repeat(7)}.`,
  data: { gameId: `g_${game}`, revision: digit.repeat(40) },
  readAt: null,
  ...more,
});
const arrive = (item: object) =>
  act(() => {
    FakeEventSource.last.dispatchEvent(new MessageEvent('upstream.update', { data: JSON.stringify(item) }));
  });

function Source() {
  return <p>Source screen {JSON.stringify(useLocation().state)}</p>;
}

function open(playActions = true) {
  renderHook(() => useNotificationFeed('owner'));
  return render(
    <MemoryRouter>
      <Toasts playActions={playActions} />
      <Routes>
        <Route path="/" element={null} />
        <Route path="/all/game/:gameId/source" element={<Source />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  game += 1;
  unread = [];
  accepts = true;
  posts.length = 0;
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push([url, JSON.parse(String(init.body))]);
      return new Response(null, { status: accepts ? 204 : 503 });
    }
    return Response.json(url.includes('kind=upstream.update') ? unread : []);
  });
});

afterEach(() => {
  act(() => setUpdateOwner(undefined));
  cleanup();
  vi.unstubAllGlobals();
});

const later = () => screen.queryByRole('button', { name: 'Later' });

it('offers an unread revision with both choices, and keeps Later with the account', async () => {
  unread = [notice('2')];
  open();
  act(() => FakeEventSource.last.onopen!());
  await waitFor(() => expect(later()).toBeVisible());
  expect(screen.getByRole('status')).toHaveTextContent('3 new commits, 1111111 → 2222222.');
  fireEvent.click(later()!);
  expect(later()).toBeNull();
  await waitFor(() =>
    expect(posts).toEqual([
      [`/api/v1/games/g_${game}/upstream-update/answer`, { upstreamRevision: '2'.repeat(40), answer: 'later' }],
    ]),
  );
  arrive(notice('2'));
  expect(later()).toBeNull();
  arrive(notice('3'));
  expect(later()).toBeVisible();
});

it('opens the source screen, which starts the integration', () => {
  open();
  arrive(notice('2'));
  fireEvent.click(screen.getByRole('button', { name: 'Integrate with an agent' }));
  expect(screen.getByText(`Source screen {"integrate":"${'2'.repeat(40)}"}`)).toBeVisible();
  expect(later()).toBeNull();
  expect(posts).toEqual([]);
});

it('asks again when Later could not be kept', async () => {
  accepts = false;
  open();
  arrive(notice('2'));
  fireEvent.click(later()!);
  expect(later()).toBeNull();
  await waitFor(() => expect(later()).toBeVisible());
});

it('shows only the newest revision of a game, and none that was answered', () => {
  open();
  arrive(notice('2', { readAt: '2027-01-02T08:00:00.000Z' }));
  expect(later()).toBeNull();
  arrive(notice('2'));
  arrive(notice('3'));
  expect(screen.getAllByRole('button', { name: 'Later' })).toHaveLength(1);
  expect(screen.getByRole('status')).toHaveTextContent('3333333');
});

it('waits while a game is being played, and leaves with its account', () => {
  const { rerender } = open(false);
  arrive(notice('2'));
  expect(later()).toBeNull();
  rerender(
    <MemoryRouter>
      <Toasts />
    </MemoryRouter>,
  );
  expect(later()).toBeVisible();
  act(() => setUpdateOwner('someone-else'));
  expect(later()).toBeNull();
});

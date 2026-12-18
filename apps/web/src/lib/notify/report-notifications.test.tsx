import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { Toasts } from './Toasts';
import { useNotificationFeed } from './feed';
import { dismissToast, notifyState, setUpdateOwner } from './slice';

class FakeEventSource extends EventTarget {
  static CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(public url: string) {
    super();
    FakeEventSource.instances.push(this);
  }
}
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
function Feed() {
  useNotificationFeed('player');
  return null;
}
afterEach(() => {
  for (const toast of notifyState().toasts) dismissToast(toast.id);
  setUpdateOwner(undefined);
  vi.unstubAllGlobals();
});

it('does not restore a dismissed notice from a delayed unread response', async () => {
  const notice = {
    id: 'n_delayed',
    userId: 'player',
    kind: 'report.needs_info',
    title: 'More details needed',
    body: 'Please describe it.',
  };
  let release!: (response: Response) => void;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      url.includes('kind=report.needs_info')
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : Promise.resolve(new Response(null, { status: 204 })),
    ),
  );
  vi.stubGlobal('EventSource', FakeEventSource);
  const { container } = render(
    <MemoryRouter>
      <Feed />
      <Toasts />
    </MemoryRouter>,
  );
  const stack = container.querySelector('.notify-stack') as HTMLElement;
  const source = FakeEventSource.instances.at(-1)!;
  act(() => source.dispatchEvent(new MessageEvent('report.needs_info', { data: JSON.stringify(notice) })));
  // ReportNeedsInfoPlayer draws the notice as the canvas's plain pane, not the glass rim (Kevin 12-17: copy the board).
  expect(
    within(stack)
      .getByText(/Please describe it/)
      .closest('.ogm-glass-pane'),
  ).toHaveClass('ogm-pane-canvas');
  fireEvent.click(within(stack).getByRole('button', { name: 'Dismiss notification' }));
  await waitFor(() => expect(within(stack).queryByText(/Please describe it/)).toBeNull());
  await act(async () => release(json([notice])));
  expect(within(stack).queryByText(/Please describe it/)).toBeNull();
});

it('shows and retains unread player notices until the player acknowledges them', async () => {
  const notice = {
    id: 'n_report',
    userId: 'player',
    kind: 'report.needs_info',
    title: 'More details needed',
    body: 'Please file another report.',
    data: { reportId: 'r1', excerpt: 'Door stuck' },
  };
  const fetcher = vi.fn(async (url: string) =>
    url.includes('kind=report.needs_info')
      ? json([notice])
      : url === '/api/v1/reports/r1?context=1'
        ? json({ gameId: 'g1', gameTitle: 'Cellar', gameSlug: 'cellar' })
        : new Response(null, { status: 204 }),
  );
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('EventSource', FakeEventSource);
  const { container } = render(
    <MemoryRouter>
      <Feed />
      <Toasts />
      <Routes>
        <Route path="/play/cellar" element={<h1>Cellar game</h1>} />
      </Routes>
    </MemoryRouter>,
  );
  const source = FakeEventSource.instances.at(-1)!;
  const stack = container.querySelector('.notify-stack') as HTMLElement;
  expect(await within(stack).findByText(/More details needed/)).toBeVisible();
  expect(await within(stack).findAllByText('Cellar')).toHaveLength(1);
  expect(within(stack).getByText(/Door stuck/)).toBeVisible();
  act(() => source.onopen?.());
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/n_report/read'))).toBe(false);
  act(() => source.dispatchEvent(new MessageEvent('report.needs_info', { data: JSON.stringify(notice) })));
  expect(within(stack).getAllByRole('button', { name: 'Dismiss notification' })).toHaveLength(1);
  const live = { ...notice, id: 'n_live', body: 'Please describe the second problem.' };
  act(() => source.dispatchEvent(new MessageEvent('report.needs_info', { data: JSON.stringify(live) })));
  expect(within(stack).getByText(/second problem/)).toBeVisible();
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/n_live/read'))).toBe(false);
  fireEvent.click(within(stack).getAllByRole('button', { name: 'Dismiss notification' })[0]!);
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url.endsWith('/n_report/read'))).toBe(true));
  expect(within(stack).queryByText(/Please file another report/)).toBeNull();
  fireEvent.click(within(stack).getByRole('button', { name: 'Open Cellar' }));
  expect(await screen.findByRole('heading', { name: 'Cellar game' })).toBeVisible();
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/n_live/read'))).toBe(true);
});

it('rejects another account’s delayed unread response and live event', async () => {
  const other = { id: 'n_other', userId: 'other', kind: 'report.needs_info', title: 'Private report', body: 'Secret' };
  let release!: (response: Response) => void;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      url.includes('kind=report.needs_info')
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : Promise.resolve(new Response(null, { status: 204 })),
    ),
  );
  vi.stubGlobal('EventSource', FakeEventSource);
  const { container } = render(
    <MemoryRouter>
      <Feed />
      <Toasts />
    </MemoryRouter>,
  );
  const source = FakeEventSource.instances.at(-1)!;
  await act(async () => release(json([other])));
  act(() => source.dispatchEvent(new MessageEvent('report.needs_info', { data: JSON.stringify(other) })));
  expect(within(container).queryByText(/Secret/)).toBeNull();
});

it('does not consume a notice until its game loads and retries a temporary failure', async () => {
  const notice = {
    id: 'n_retry',
    userId: 'player',
    kind: 'report.needs_info',
    title: 'More details needed',
    body: 'Please add details.',
    data: { reportId: 'r1' },
  };
  let release!: (response: Response) => void;
  let attempts = 0;
  const fetcher = vi.fn((url: string) => {
    if (url.includes('kind=report.needs_info')) return Promise.resolve(json([notice]));
    if (url.includes('/reports/r1?context=1')) {
      if (++attempts === 1)
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      return Promise.resolve(json({ gameId: 'g1', gameTitle: 'Cellar', gameSlug: 'cellar' }));
    }
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('EventSource', FakeEventSource);
  const { container } = render(
    <MemoryRouter>
      <Feed />
      <Toasts />
    </MemoryRouter>,
  );
  const stack = container.querySelector('.notify-stack') as HTMLElement;
  expect(await within(stack).findByRole('button', { name: 'Open games' })).toBeDisabled();
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/n_retry/read'))).toBe(false);
  await act(async () => release(new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } })));
  fireEvent.click(await within(stack).findByRole('button', { name: 'Retry opening game' }));
  expect(await within(stack).findByRole('button', { name: 'Open Cellar' })).toBeEnabled();
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/n_retry/read'))).toBe(false);
});

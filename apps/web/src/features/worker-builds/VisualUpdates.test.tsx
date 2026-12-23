import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { useTaskRead, useTaskStills } from './useTaskReads';
import { VisualUpdates } from './VisualUpdates';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 's' } } }),
}));

const PATH = '/games/game/tickets/12/stills';
type Media = ComponentProps<typeof VisualUpdates>['media'];
const Section = ({ media }: { media?: Media }) => (
  <VisualUpdates {...useTaskStills(useTaskRead({ gameId: 'game', ticket: '12' }, 'owner'))} media={media} />
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(replies: (() => Response | Promise<Response>)[], media?: Media) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => (replies.length > 1 ? replies.shift()! : replies[0]!)());
  vi.stubGlobal('fetch', fetch);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Section media={media} />
    </QueryClientProvider>,
  );
  return fetch;
}
const still = (id: string, minutesAgo: number, lane: string) => ({
  id,
  at: new Date(Date.now() - minutesAgo * 60_000 - 5_000).toISOString(),
  lane,
  blobId: `sha256:${id.repeat(64)}`,
});

it('shows each still with its capture time, age and lane, in the feed’s order', async () => {
  const stills = [
    still('d', 0, 'Camp props'),
    still('a', 3, 'Tree clusters'),
    still('b', 65, 'Road layout'),
    still('c', 60 * 49, 'Prototype'),
  ];
  const fetch = show([() => Response.json({ stills, pending: 0 })]);
  const image = await screen.findByRole('img', { name: 'Tree clusters still' });
  expect(String(fetch.mock.calls[0]![0])).toContain(PATH);
  expect(image.getAttribute('src')).toContain(`/blobs/sha256/${'a'.repeat(64)}`);
  const figures = screen.getAllByRole('figure');
  expect(figures.map((figure) => figure.querySelector('figcaption span')?.textContent)).toEqual([
    'Just now',
    '3 min ago',
    '1 h ago',
    '2 d ago',
  ]);
  expect(within(figures[1]!).getByText('Tree clusters')).toBeVisible();
  const time = figures[1]!.querySelector('time')!;
  expect(time).toHaveAttribute('datetime', stills[1]!.at);
  expect(time.textContent).toMatch(/^\d{2}:\d{2}$/);
});

// The files a worker saves on the task are pictures of the same work: one section, each picture once.
it('puts the files saved on the task among the stills, newest first', async () => {
  const file = (id: string, minutesAgo: number, letter: string, caption: string) => ({
    id,
    kind: 'image' as const,
    blobId: `sha256:${letter.repeat(64)}`,
    caption,
    capturedAt: still(id, minutesAgo, '').at,
  });
  const media = [
    { ...file('m0', 0, 'c', 'No date'), capturedAt: 'soon' },
    file('m1', 20, 'b', 'Title card, saved first'),
    file('m2', 1, 'b', 'Title card'),
  ];
  show([() => Response.json({ stills: [still('a', 3, 'Tree clusters')], pending: 0 })], media);
  await screen.findByRole('img', { name: 'Tree clusters still' });
  const names = screen.getAllByRole('img').map((image) => image.getAttribute('alt'));
  expect(names).toEqual(['Title card', 'Tree clusters still', 'No date']);
  expect(screen.queryByText(/Invalid|NaN/u)).toBeNull();
});

// Kevin 2026-12-22 on a task's details: "Not too much detail here. We do want to keep it relatively concise".
it('shows the loading and error states of the board, and no section when there are no pictures', async () => {
  show([
    () => Response.json({ error: 'stills_unavailable' }, { status: 503 }),
    () => Response.json({ stills: [], pending: 0 }),
  ]);
  expect(screen.getByRole('status', { name: 'Loading visual updates' })).toBeVisible();
  expect(await screen.findByText('Couldn’t load visual updates')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Visual updates' })).toBeNull());
});

it('keeps loading while the first stills are still being copied', async () => {
  const fetch = show([() => Response.json({ stills: [], pending: 2 })]);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.getByRole('status', { name: 'Loading visual updates' })).toBeVisible();
});

it('never shows a prior visit’s stills before a fresh access check', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000 } } });
  const view = () => (
    <QueryClientProvider client={client}>
      <Section />
    </QueryClientProvider>
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ stills: [still('a', 3, 'Private lane')], pending: 0 })),
  );
  const first = render(view());
  expect(await screen.findByText('Private lane')).toBeVisible();
  first.unmount();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ error: 'forbidden' }, { status: 403 })),
  );
  render(view());
  expect(screen.queryByText('Private lane')).toBeNull();
  expect(await screen.findByText('Couldn’t load visual updates')).toBeVisible();
  expect(screen.queryByText('Private lane')).toBeNull();
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GamesScreen } from './GamesScreen';

/* #4702: a maker finds the games they may only fork in the library, with Fork in place of Play and no way to change them. */
const account = vi.hoisted(() => ({ capability: 'creator' as 'creator' | 'player' }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u_1' }, session: { id: 's' } } }),
}));
vi.mock('../../lib/api/capability', () => ({
  useCreatorCapability: () => account.capability === 'creator',
  useCapability: () => ({ data: { capability: account.capability }, isPending: false }),
}));
vi.mock('../admin/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../admin/api')>()),
  useAdminMe: () => ({
    attested: true,
    isError: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    data: { user: { id: 'u_1' }, capability: account.capability, platformRole: 'none' },
  }),
}));

const mine = { id: 'mine', title: 'Mine', ownerId: 'u_1', repo: null, canPlay: true, canEdit: true, createdAt: '1' };
const soon = {
  ...{ id: 'soon', title: 'Soon', ownerId: 'u_2', repo: null, createdAt: '2' },
  ...{ canPlay: false, canEdit: false, releaseState: 'coming_soon', visibility: 'listed' },
};
const hidden = {
  ...{ id: 'theirs', title: 'Theirs', creatorName: 'Sam', createdAt: '3' },
  ...{ visibility: 'private', releaseState: 'released' },
};
let forkable: () => Response;
let forks: object;
let copied: () => Response;
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'x-ogm-user-id': 'u_1', 'x-ogm-capability': 'creator', 'x-ogm-platform-role': 'none' },
  });
const fetcher = vi.fn<typeof fetch>(async (input) => {
  const url = String(input);
  if (url.endsWith('/games')) return json({ games: [mine, soon] });
  if (url.endsWith('/forkable-games')) return forkable();
  if (url.endsWith('/forks')) return json(forks);
  if (url.endsWith('/fork-check')) return json({ state: 'ready', refusal: null });
  if (url.endsWith('/fork')) return copied();
  if (url.includes('/jobs')) return json({ jobs: [] });
  if (url.endsWith('/commands')) return json({ commands: [] });
  return json({ error: 'not_found' }, 404);
});

beforeEach(() => {
  account.capability = 'creator';
  forkable = () => json({ games: [soon, hidden] });
  forks = { forkedFrom: null, forkReleaseId: 'r1', forkRefusal: null, canOffer: false, forks: [], offers: [] };
  copied = () => json({ game: { id: 'copy' } }, 201);
  fetcher.mockClear();
  localStorage.clear();
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Location() {
  const { pathname, search } = useLocation();
  return <output data-testid="location">{pathname + search}</output>;
}

function open(spotlight?: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[spotlight ? `/all?spotlight=${spotlight}` : '/all']}>
        <GamesScreen />
        <Location />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const tiles = () => [...document.querySelectorAll('[data-game-id]')].map((cell) => cell.getAttribute('data-game-id'));

const forkButton = () => screen.findByText('Fork this game', { selector: 'button:enabled, button:enabled *' });

it('lists fork-only games last, and forks one into the editor', async () => {
  open('theirs');
  const fork = await screen.findByRole('button', { name: 'Fork' });
  expect(tiles()).toEqual(['mine', 'soon', 'theirs']);
  for (const name of ['Play', 'Edit', 'Theirs settings']) expect(screen.queryByRole('button', { name })).toBeNull();
  fireEvent.click(fork);
  fireEvent.click(await forkButton());
  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/g/copy?mode=edit'));
  const request = fetcher.mock.calls.find(([url]) => String(url).endsWith('/games/theirs/fork'))!;
  expect(JSON.parse(String(request[1]?.body))).toEqual({ releaseId: 'r1', visibility: 'private' });
});

it('offers Fork on a coming-soon game the library already lists', async () => {
  open('soon');
  expect(await screen.findByRole('button', { name: 'Fork' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
});

it('says why a game cannot be forked', async () => {
  forks = { ...forks, forkReleaseId: null, forkRefusal: 'not_published' };
  open('theirs');
  fireEvent.click(await screen.findByRole('button', { name: 'Fork' }));
  expect(await screen.findByText('This game has no published version to fork yet.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Fork this game' })).toBeNull();
});

it('shows the commit service’s own reason when it refuses the copy', async () => {
  const detail = 'This imported game is built by its own engine.';
  copied = () => json({ verdict: { allowed: false, reasons: [{ code: 'path', detail }] } }, 502);
  open('theirs');
  fireEvent.click(await screen.findByRole('button', { name: 'Fork' }));
  fireEvent.click(await forkButton());
  expect(await screen.findByRole('alert')).toHaveTextContent(detail);
});

it('never asks for a player, and keeps the library when the host has no such list', async () => {
  account.capability = 'player';
  open();
  await waitFor(() => expect(tiles()).toEqual(['mine', 'soon']));
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/forkable-games'))).toBe(false);
  cleanup();
  account.capability = 'creator';
  forkable = () => json({ error: 'not_found' }, 404);
  open();
  await waitFor(() => expect(tiles()).toEqual(['mine', 'soon']));
});

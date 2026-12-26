import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { route as source } from '../routes/external-game/route';
import { LiveScreen } from '../routes/live/LiveScreen';
import { route as notFound } from '../routes/not-found/route';
import { ResourcesRoute } from '../routes/settings/ResourcesRoute';
import { collectScreenRoutes } from './router';
import type { ScreenRoute } from './screen';

// #3968: addresses that left a player on a developer page or on a screen for makers.
const account = vi.hoisted(() => ({ capability: 'player' as 'player' | 'creator' }));
vi.mock('../lib/api/capability', async (original) => ({
  ...(await original<typeof import('../lib/api/capability')>()),
  useCapability: () => ({ data: account, isPending: false, isError: false }),
}));
vi.mock('../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u1' } }, isPending: false }) }));
vi.mock('../lib/notify', () => ({ Toasts: () => null, useNotificationFeed: () => undefined }));
vi.mock('../features/build-chat/BuildChatDock', () => ({ BuildChatDock: () => null }));
vi.mock('../features/energy/EnergyScreen', () => ({ EnergyScreen: () => <h1>Resources</h1> }));
vi.mock('../routes/external-game/ExternalGameScreen', () => ({ ExternalGameScreen: () => <h1>Source</h1> }));
vi.mock('./StudioMenu', () => ({ StudioMenu: () => <button type="button">Menu</button> }));

afterEach(cleanup);

const heading = (path: string, name: string): ScreenRoute => ({
  path,
  element: <h1>{name}</h1>,
  chrome: 'app',
  auth: 'none',
});

function open(path: string, capability: 'player' | 'creator') {
  account.capability = capability;
  const routes = collectScreenRoutes({
    games: { route: heading('/all', 'Games') },
    catalogue: { route: heading('/all/catalogue', 'Catalogue') },
    asset: { route: heading('/all/catalogue/asset/:assetId', 'Asset') },
    settings: { route: heading('/settings', 'Settings') },
    energy: { route: { path: '/settings/energy', element: <ResourcesRoute />, chrome: 'app', auth: 'none' } },
    source: { route: { ...source, auth: 'none' } },
    notFound: { route: notFound },
  });
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

it.each(['player', 'creator'] as const)('shows a %s an app page for an unknown address', async (capability) => {
  open('/all/energy', capability);
  expect(await screen.findByRole('status')).toHaveTextContent('This page doesn’t exist.');
  expect(screen.getByRole('link', { name: 'Your games' })).toHaveAttribute('href', '/all');
  expect(screen.getByRole('button', { name: 'Menu' })).toBeVisible();
});

it.each([
  ['/all/catalogue', 'Games', 'Catalogue'],
  ['/all/catalogue/asset/a%3Ab', 'Games', 'Asset'],
  ['/settings/energy', 'Settings', 'Resources'],
  ['/all/game/g1/source', 'Games', 'Source'],
])('sends a player from %s to %s and leaves a maker there', async (path, away, maker) => {
  open(path, 'player');
  expect(await screen.findByRole('heading', { name: away })).toBeVisible();
  cleanup();
  open(path, 'creator');
  expect(await screen.findByRole('heading', { name: maker })).toBeVisible();
});

it('gives a preview link that does not load a way back to the games', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ error: 'game_not_found' }, { status: 404 })),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/live/demo/12']}>
        <Routes>
          <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('link', { name: 'Your games' })).toHaveAttribute('href', '/all');
  expect(screen.getByRole('status')).toHaveTextContent('The game did not load.');
  vi.unstubAllGlobals();
});

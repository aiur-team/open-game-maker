import { destroy, init } from '@noriginmedia/norigin-spatial-navigation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ResourceContexts } from '@ogm/contracts/browser';
import { createMemoryRouter, RouterProvider, type InitialEntry } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { ResourcesRoute } from './ResourcesRoute';
import { GAMES_RESOURCES_PATH, SETTINGS_RESOURCES_PATH } from './resources-location';
import { SettingsResources } from './SettingsResources';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));

afterEach(() => {
  cleanup();
  destroy();
  vi.unstubAllGlobals();
});

function mountResources(initialEntries: InitialEntry[], resources?: ResourceContexts) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      resources ? Response.json(resources) : Response.json({ error: 'unavailable' }, { status: 503 }),
    ),
  );
  const router = createMemoryRouter(
    [
      { path: SETTINGS_RESOURCES_PATH, element: <ResourcesRoute /> },
      { path: '/all', element: <h1>Game select</h1> },
      { path: '/settings', element: <SettingsResources /> },
    ],
    { initialEntries },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

it('returns to game select without reopening Resources on browser Back', async () => {
  const library = '/all?spotlight=game-1';
  const router = mountResources(['/settings', library]);
  await act(() => router.navigate(GAMES_RESOURCES_PATH, { state: { resourcesFrom: library } }));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));

  expect(router.state.location).toMatchObject({ pathname: '/all', search: '?spotlight=game-1' });
  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe('/settings');
});

it('returns to the existing opener when browser Forward reopens Resources', async () => {
  const library = '/all?spotlight=game-1';
  const router = mountResources(['/settings', library]);
  await act(() => router.navigate(GAMES_RESOURCES_PATH, { state: { resourcesFrom: library } }));
  await act(() => router.navigate(-1));
  await act(() => router.navigate(1));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));

  expect(router.state.location).toMatchObject({ pathname: '/all', search: '?spotlight=game-1' });
  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe('/settings');
});

it('replaces a direct Resources entry with the canonical internal fallback', async () => {
  const router = mountResources([
    '/settings',
    { pathname: SETTINGS_RESOURCES_PATH, search: '?from=games', state: { resourcesFrom: '//example.org' } },
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));

  expect(router.state.location.pathname).toBe('/all');
  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe('/settings');
});

it.each(['/settings', '/settings/'])('returns to %s without reopening Resources on browser Back', async (settings) => {
  const router = mountResources(['/all', settings]);
  fireEvent.click(screen.getByRole('link', { name: 'Resources' }));
  expect(router.state.location.pathname).toBe(SETTINGS_RESOURCES_PATH);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(router.state.location.pathname).toBe(settings);
  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe('/all');
});

it('moves focus with controller arrows and backs through the game drill-down before leaving Resources', async () => {
  init({ shouldFocusDOMNode: true });
  const meter = { usedPercent: null, resetsAt: null, period: null, basis: 'unknown' } as const;
  const share = { mineralsPercent: null, gasPercent: null };
  const router = mountResources(['/all'], {
    meters: { minerals: meter, gas: meter },
    attribution: {
      minerals: { basis: 'unknown', startsAt: '2026-12-10T00:00:00Z', resetsAt: '2026-12-17T00:00:00Z' },
      gas: { basis: 'unknown' },
      unassigned: share,
    },
    games: [{ id: 'road', slug: 'road', title: 'Forest Road', imageUrl: null, active: [], previous: [], ...share }],
  });
  await act(() => router.navigate(GAMES_RESOURCES_PATH, { state: { resourcesFrom: '/all' } }));
  const game = await screen.findByRole('button', { name: /^Forest Road/ });
  const back = screen.getByRole('button', { name: 'Back' });
  expect(back).toHaveFocus();

  fireEvent.keyDown(back, { key: 'ArrowDown' });
  expect(game).toHaveFocus();
  // The gamepad poller clicks the focused control only when Enter was not cancelled.
  expect(fireEvent.keyDown(game, { key: 'Enter' })).toBe(true);
  fireEvent.click(game);
  const drillBack = screen.getByRole('button', { name: 'All games' });
  expect(drillBack).toHaveFocus();

  drillBack.blur();
  expect(document.body).toHaveFocus();
  fireEvent.keyDown(document.body, { key: 'ArrowDown' });
  expect(back).toHaveFocus();
  fireEvent.keyDown(back, { key: 'Escape' });
  const restoredGame = screen.getByRole('button', { name: /^Forest Road/ });
  expect(restoredGame).toHaveFocus();
  fireEvent.keyDown(restoredGame, { key: 'Escape' });
  expect(router.state.location.pathname).toBe('/all');
});

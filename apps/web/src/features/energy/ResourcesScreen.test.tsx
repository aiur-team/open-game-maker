import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EnergyView, ResourceAdminContexts, ResourceContexts, ResourceGame } from '@ogm/contracts/browser';

import { ResourcesScreen } from './ResourcesScreen';
import { UsedByGame, UsedByPerson } from './UsedBy';

const account = vi.hoisted(() => ({ role: 'none' as 'admin' | 'none' }));
vi.mock('../../lib/api/capability', () => ({ useCapability: () => ({ data: { platformRole: account.role } }) }));

const period = {
  startsAt: '2026-12-14T08:00:00.000Z',
  resetsAt: '2026-12-21T08:00:00.000Z',
  minerals: 'estimate',
  gas: 'estimate',
} as const;
const view: EnergyView = {
  level: 'healthy',
  preference: 'balanced',
  windows: [],
  services: [],
  sources: [
    {
      id: 'claude:seven_day',
      label: 'Claude',
      usedPercent: 38,
      resetsAt: '2026-12-17T17:00:00.000Z',
      basis: 'reported',
      observedAt: '2026-12-16T22:00:00.000Z',
      stale: false,
    },
    { id: 'fal', label: 'fal', usedPercent: 60, resetsAt: null, basis: 'estimate', observedAt: null, stale: false },
  ],
};
const task = (id: string, title: string, minerals: number | null, gas: number | null) => ({
  id,
  title,
  imageUrl: null,
  mineralsPercent: minerals,
  gasPercent: gas,
});
const cellar: ResourceGame = {
  id: 'g_cellar',
  slug: 'goblin-cellar',
  title: 'Goblin Cellar',
  imageUrl: null,
  // 46.6% of this week's recorded coding use: 17.7% of the allowance while 38% of it is used.
  mineralsPercent: 46.6,
  gasPercent: 22,
  active: [task('j_torch', 'Torch light flicker', 3.1, null)],
  // A failed build that used Gas is still listed as previous work, but it did not ship.
  previous: [
    task('j_potion', 'Health potion pickup', 2, 3.2),
    { ...task('j_fail', 'Broken lantern', 0, 1), stopped: true },
  ],
};
const dusk: ResourceGame = { ...cellar, id: 'g_dusk', slug: 'dusk', title: 'Dusk Helm', active: [], previous: [] };
const games: ResourceContexts = { period, games: [cellar, dusk] };
const admin: ResourceAdminContexts = {
  period,
  players: [{ id: 'u_kit', name: 'Kit', mineralsPercent: 27.5, gasPercent: 47, games: [cellar, dusk] }],
  assets: [
    {
      kind: 'models',
      label: '3D models',
      provider: 'fal',
      count: 6,
      gasPercent: 24,
      items: [{ id: '0', label: 'Merchant stall', detail: 'Dusk Helm · Kit', gasPercent: 4.8 }],
    },
  ],
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <output data-testid="location">{pathname + search}</output>;
}

type Editor = Parameters<typeof ResourcesScreen>[0];

function open(shown: 'my-games' | 'everyone' | Editor, energy: EnergyView = view) {
  account.role = shown === 'everyone' ? 'admin' : 'none';
  const replies: Record<string, unknown> = {
    '/energy': energy,
    '/energy/resources': games,
    '/energy/resources/admin': admin,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => Response.json(replies[url.replace('/api/v1', '')] ?? {})),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        {shown === 'my-games' ? (
          <UsedByGame />
        ) : shown === 'everyone' ? (
          <UsedByPerson />
        ) : (
          <ResourcesScreen {...shown} />
        )}
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Resources by context (#3050)', () => {
  it('lists my games for Budget, then one game with its tasks', async () => {
    open('my-games');
    const row = await screen.findByRole('button', { name: /Goblin Cellar/ });
    expect(row).toHaveTextContent('1 working · 1 finished');
    expect(row).toHaveTextContent('46.6%');
    fireEvent.click(row);
    const sheet = screen.getByRole('dialog', { name: 'Goblin Cellar' });
    expect(within(sheet).getByText('Minerals 46.6% · Gas 22%')).toBeVisible();
    expect(within(sheet).getByRole('region', { name: 'Working now' })).toHaveTextContent('Torch light flicker');
    expect(within(sheet).getByRole('region', { name: 'Finished' })).toHaveTextContent('Health potion pickup');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    // Members never ask for the admin ledger, so no dollars can reach them.
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).not.toContainEqual(expect.stringContaining('/admin'));
  });

  it('opens from a game’s editor with only that game: its share, its tasks and its previous work', async () => {
    const back = '/g/g_cellar?mode=edit&v=b_side';
    open({ game: { id: 'g_cellar', title: 'Goblin Cellar' }, back });
    expect(await screen.findByText('This game, this period')).toBeVisible();
    expect(screen.getByText('Goblin Cellar')).toBeVisible();
    // One card combines Minerals and Gas, and gives each one's share, reset and period.
    const both = screen.getByRole('region', { name: 'Minerals and Gas' });
    expect(both).toHaveTextContent('51%left');
    expect(both).toHaveTextContent(/Minerals 62% · resets .*17.* · Weekly/);
    expect(both).toHaveTextContent('Gas 40%');
    expect(both).not.toHaveTextContent('$');
    expect(screen.getByText('This game, this period').parentElement).toHaveTextContent('17.7%');
    expect(screen.getByRole('region', { name: 'Working now' })).toHaveTextContent('Torch light flicker');
    expect(screen.queryByText('Dusk Helm')).toBeNull();
    expect(screen.queryByText('Health potion pickup')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Previous work/ }));
    expect(screen.getByText('Health potion pickup')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('location')).toHaveTextContent(back);
  });

  it('lists the people for an admin, then one person with the games', async () => {
    open('everyone');
    const row = await screen.findByRole('button', { name: /Kit/ });
    expect(row).toHaveTextContent('2 games · 3 tasks');
    expect(row).toHaveTextContent('27.5%');
    fireEvent.click(row);
    expect(screen.getByRole('dialog', { name: 'Kit' })).toHaveTextContent(
      /Goblin Cellar1 working · 1 finished · Minerals 46.6% · Gas 22%/,
    );
  });
});

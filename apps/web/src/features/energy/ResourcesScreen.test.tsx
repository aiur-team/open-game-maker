import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  EnergyAdminView,
  EnergyView,
  ResourceAdminContexts,
  ResourceContexts,
  ResourceGame,
} from '@ogm/contracts/browser';

import { ResourcesScreen } from './ResourcesScreen';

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
  players: [{ id: 'u_kevin', name: 'Kevin', mineralsPercent: 27.5, gasPercent: 47, games: [cellar, dusk] }],
  assets: [
    {
      kind: 'models',
      label: '3D models',
      provider: 'fal',
      count: 6,
      gasPercent: 24,
      items: [{ id: '0', label: 'Merchant stall', detail: 'Dusk Helm · Kevin', gasPercent: 4.8 }],
    },
  ],
};
const adminView = {
  ...view,
  resources: [
    {
      id: 'codex/default',
      label: 'Codex',
      provider: 'codex',
      account: null,
      kind: 'subscription_window',
      serves: ['coding'],
      unit: 'percent',
      used: 38,
      limit: 100,
      left: 62,
      range: null,
      basis: 'reported',
      resetsAt: '2026-12-17T17:00:00.000Z',
      observedAt: null,
      ageMs: null,
      freshness: 'fresh',
      state: 'available',
      origin: 'aiur.usage',
      editable: false,
    },
    {
      id: 'fal/ledger',
      label: 'fal',
      provider: 'fal',
      account: null,
      kind: 'metered_spend',
      serves: ['images'],
      unit: 'usd',
      used: 3,
      limit: 5,
      left: 2,
      range: null,
      basis: 'estimate',
      resetsAt: null,
      observedAt: null,
      ageMs: null,
      freshness: 'fresh',
      state: 'available',
      origin: 'ogm.ledger',
      editable: false,
    },
  ],
} as unknown as EnergyAdminView;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <output data-testid="location">{pathname + search}</output>;
}

type Context = Parameters<typeof ResourcesScreen>[0];

function open(shown: 'games' | 'admin' | Extract<Context, { context: 'editor' }>, energy: EnergyView = view) {
  account.role = shown === 'admin' ? 'admin' : 'none';
  const props: Context = typeof shown === 'string' ? { context: shown } : shown;
  const replies: Record<string, unknown> = {
    '/energy': energy,
    '/energy/admin': adminView,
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
        <ResourcesScreen {...props} />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Resources by context (#3050)', () => {
  it('opens from game select with the shared cards and every game, then one game split into its tasks', async () => {
    open('games');
    expect(screen.getByText('All games')).toBeVisible();
    // One card combines Minerals and Gas, and gives each one's share, reset and period.
    const both = await screen.findByRole('region', { name: 'Minerals and Gas' });
    expect(both).toHaveTextContent('51%left');
    expect(both).toHaveTextContent(/Minerals 62% · resets .*17.* · Weekly/);
    expect(both).toHaveTextContent('Gas 40%');
    expect(both).not.toHaveTextContent('$');

    const row = await screen.findByRole('button', { name: /Goblin Cellar/ });
    expect(row).toHaveTextContent('1 working · 1 shipped');
    expect(row).toHaveTextContent('17.7%');
    expect(row).not.toHaveTextContent('46.6%');
    expect(screen.getByRole('button', { name: /Dusk Helm/ })).toBeVisible();

    fireEvent.click(row);
    const detail = screen.getByRole('region', { name: 'Goblin Cellar' });
    expect(within(detail).getByRole('region', { name: 'Working now' })).toHaveTextContent('Torch light flicker');
    // Previous work stays folded until asked for.
    expect(within(detail).queryByText('Health potion pickup')).toBeNull();
    fireEvent.click(within(detail).getByRole('button', { name: /Previous work/ }));
    expect(within(detail).getByText('Health potion pickup')).toBeVisible();

    // The phone's back orb returns to the list.
    fireEvent.click(within(detail).getByRole('button', { name: 'All games' }));
    expect(screen.getByRole('button', { name: /Dusk Helm/ })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Dusk Helm/ }));
    expect(screen.getByText('No agents working')).toBeVisible();
    // Members never ask for the admin ledger, so no dollars can reach them.
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).not.toContainEqual(
      expect.stringContaining('/energy/admin'),
    );
  });

  it('opens from a game’s editor with only that game: its share, its tasks and its previous work', async () => {
    const back = '/g/g_cellar?mode=edit&v=b_side';
    open({ context: 'editor', game: { id: 'g_cellar', title: 'Goblin Cellar' }, back });
    expect(await screen.findByText('This game, this period')).toBeVisible();
    expect(screen.getByText('Goblin Cellar')).toBeVisible();
    expect(screen.getByRole('region', { name: 'Minerals and Gas' })).toHaveTextContent('Minerals 62%');
    expect(screen.getByText('This game, this period').parentElement).toHaveTextContent('17.7%');
    expect(screen.getByRole('region', { name: 'Working now' })).toHaveTextContent('Torch light flicker');
    expect(screen.queryByText('Dusk Helm')).toBeNull();
    expect(screen.queryByText('Health potion pickup')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Previous work/ }));
    expect(screen.getByText('Health potion pickup')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('location')).toHaveTextContent(back);
  });

  it('scales game shares by the weekly Minerals window, not a fuller five-hour one', async () => {
    const fiveHour = { ...view.sources![0]!, id: 'claude:five_hour', usedPercent: 90 };
    open('games', { ...view, sources: [fiveHour, ...view.sources!] });
    // The card shows the tightest window; the rows are this week's use, so they follow the weekly 38%.
    expect(await screen.findByRole('region', { name: 'Minerals and Gas' })).toHaveTextContent('Minerals 10%');
    expect(await screen.findByRole('button', { name: /Goblin Cellar/ })).toHaveTextContent('17.7%');
  });

  it('still lists the games when the energy bundle predates sources (#1217), with the balances unknown', async () => {
    const legacy: Partial<EnergyView> = { ...view };
    delete legacy.sources;
    open('games', legacy as EnergyView);
    expect(await screen.findByRole('region', { name: 'Minerals and Gas' })).toHaveTextContent('—');
    expect(await screen.findByRole('button', { name: /Goblin Cellar/ })).toBeVisible();
  });

  it('opens from admin with players, asset uses and sources, each with its drill-down', async () => {
    open('admin');
    expect(screen.getByText('Admin · all players')).toBeVisible();
    // Admins see the Gas ledger's dollars under its card; members never fetch them.
    expect(await screen.findByText(/\$2\.00 of \$5\.00 left/)).toBeVisible();
    fireEvent.click(await screen.findByRole('button', { name: /Kevin/ }));
    const kevin = screen.getByRole('region', { name: 'Kevin' });
    expect(within(kevin).getByText('Games, this period')).toBeVisible();
    expect(within(kevin).getByText('Goblin Cellar')).toBeVisible();
    fireEvent.click(within(kevin).getByRole('button', { name: 'Back to the list' }));

    fireEvent.click(screen.getByRole('button', { name: 'Assets' }));
    const models = screen.getByRole('button', { name: /3D models/ });
    expect(models).toHaveTextContent('6 made · fal');
    expect(models).toHaveTextContent('24%');
    fireEvent.click(models);
    expect(screen.getByRole('region', { name: '3D models' })).toHaveTextContent('Merchant stall');
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));

    fireEvent.click(screen.getByRole('button', { name: 'Sources' }));
    expect(await screen.findByText('Codex')).toBeVisible();
    expect(screen.getByText('62% left')).toBeVisible();
    expect(screen.getByText('40% left')).toBeVisible();
    expect(screen.getByText(/\$3\.00 of \$5\.00/)).toBeVisible();
  });
});

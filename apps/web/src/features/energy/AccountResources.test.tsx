import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentOption, EnergyView, ResourceGame } from '@ogm/contracts/browser';

import { queryClient } from '../../app/query';
import { AccountResources } from './AccountResources';
import { energyRefusalText } from './api';
import { parseLimits } from './EnergyAdmin';

const baseView: EnergyView = {
  level: 'healthy',
  preference: 'balanced',
  windows: [
    { window: 'day', usedPercent: 25, resetsAt: '2026-11-09T08:00:00.000Z' },
    { window: 'week', usedPercent: null, resetsAt: '2026-11-09T08:00:00.000Z' },
    { window: 'month', usedPercent: null, resetsAt: '2026-12-01T08:00:00.000Z' },
  ],
  services: [
    { service: 'voice', usedPercent: null },
    { service: 'images', usedPercent: null },
  ],
  sources: [],
};
// Readings as the NUC reported them on 2026-11-22: Claude fresh, Codex stale, ElevenLabs fresh.
const sources: EnergyView['sources'] = [
  {
    id: 'claude:seven_day',
    label: 'Claude',
    usedPercent: 53,
    resetsAt: '2026-11-27T09:00:00.000Z',
    basis: 'reported',
    observedAt: '2026-11-22T22:07:20.000Z',
    stale: false,
  },
  {
    id: 'codex:codex:primary',
    label: 'Codex',
    usedPercent: null,
    resetsAt: '2026-11-25T16:28:48.000Z',
    basis: 'unknown',
    observedAt: '2026-11-22T05:07:24.000Z',
    stale: true,
  },
  { id: 'fal', label: 'fal', usedPercent: 20, resetsAt: null, basis: 'estimate', observedAt: null, stale: false },
];

const efforts: AgentOption['efforts'] = ['low', 'high'];
const options: AgentOption[] = [
  { backend: 'claude', models: ['opus-5-6', 'fable-5-2'], efforts },
  { backend: 'codex', models: [], efforts },
];
const game: ResourceGame = {
  id: 'g_cellar',
  slug: 'goblin-cellar',
  title: 'Goblin Cellar',
  imageUrl: null,
  mineralsPercent: 50,
  gasPercent: 12,
  active: [{ id: 'j_torch', title: 'Torch light flicker', imageUrl: null, mineralsPercent: 10, gasPercent: null }],
  previous: [{ id: 'j_potion', title: 'Health potion pickup', imageUrl: null, mineralsPercent: 40, gasPercent: 12 }],
};

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

function serve(role: 'admin' | 'none', view: EnergyView = baseView) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace('/api/v1', '');
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init.method ?? 'GET', path, body });
    if (path === '/me') return Response.json({ platformRole: role });
    if (path === '/energy/preference') return Response.json({ ...view, preference: body.preference });
    if (path === '/energy/resources') return Response.json({ period: {}, games: [game] });
    if (path === '/energy/agent-defaults') return Response.json({ value: null, options });
    return Response.json(view);
  });
  vi.stubGlobal('fetch', fetch);
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AccountResources />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

describe('Settings > Resources (#2158)', () => {
  it('keeps Back available while resources load or fail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <AccountResources />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText('Loading…')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Back' })).toBeVisible();
    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent('Unavailable');
    expect(screen.getByRole('button', { name: 'Back' })).toBeVisible();
  });

  it('offers sign-in instead of navigating when fresh proof is required', async () => {
    const assign = vi.spyOn(window, 'dispatchEvent');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ error: 'fresh_sign_in_required' }, { status: 401 })),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AccountResources />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('link', { name: 'Sign in again' })).toHaveAttribute(
      'href',
      '/signin?next=%2F&reauth=1',
    );
    expect(assign).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'ogm:fresh-sign-in-required' }));
    assign.mockRestore();
  });
  it('shows each balance and each model as a share with its reset, never dollars, and keeps unknown as unknown', async () => {
    serve('none', { ...baseView, sources });
    const minerals = await screen.findByRole('region', { name: 'Minerals' });
    // Codex is stale, so Claude's reading sets the figure and its reset, in the viewer's own named time zone.
    expect(minerals).toHaveTextContent(/47%left/);
    expect(minerals).toHaveTextContent(/Resets .*Nov.*\d:\d\d.*(?:UTC|GMT|[A-Z]{2,4}T)/);
    expect(minerals).toHaveTextContent('Weekly');
    expect(screen.getByRole('region', { name: 'Gas' })).toHaveTextContent('80%left');

    const models = screen.getByRole('region', { name: 'Minerals by model' });
    const claude = within(models).getByRole('group', { name: 'Claude' });
    expect(claude).toHaveTextContent(/47%left/);
    expect(await within(claude).findByText('opus-5-6 · fable-5-2')).toBeVisible();
    expect(within(claude).getByRole('meter', { name: 'Claude left' })).toHaveAttribute('aria-valuenow', '47');
    const codex = within(models).getByRole('group', { name: 'Codex' });
    expect(codex).toHaveTextContent(/\?unknown.*Reset time unknown.*Reading \d+ [hd] old/);
    expect(within(codex).queryByRole('meter')).toBeNull();
    expect(document.body.textContent).not.toContain('$');
  });

  // The old page had the balances alone; the board splits the use by game, then by each of its tasks.
  it("opens one game's share of this period, its work now and its previous work", async () => {
    serve('none', { ...baseView, sources });
    fireEvent.click(await screen.findByRole('button', { name: /Goblin Cellar/ }));
    const detail = screen.getByRole('region', { name: 'Goblin Cellar' });
    // Half of this week's recorded use while 53% of the allowance is used.
    expect(detail).toHaveTextContent('26.5%');
    expect(within(detail).getByRole('region', { name: 'Working now' })).toHaveTextContent('Torch light flicker');
    fireEvent.click(within(detail).getByRole('button', { name: /Previous work/ }));
    expect(within(detail).getByText('Health potion pickup')).toBeVisible();
  });

  it('saves the Save / Balanced / Best preference', async () => {
    const calls = serve('none');
    expect(await screen.findByRole('button', { name: 'Balanced' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-pressed', 'true'));
    expect(calls).toContainEqual({ method: 'PUT', path: '/energy/preference', body: { preference: 'save' } });
  });

  it('treats a stale provider percentage as unknown on the page and the ring', async () => {
    const view = { ...baseView, sources: [{ ...sources[0]!, usedPercent: 90, stale: true }] };
    serve('none', view);
    expect(await screen.findByRole('region', { name: 'Minerals' })).toHaveTextContent('—left');
    const { energyLeftPercent } = await import('./api');
    expect(energyLeftPercent(view)).toBeNull();
  });

  // The limits form and costs moved to the admin dashboard (/admin/energy); settings shows an admin the player view.
  it('keeps limits and dollars off the settings screen, even for an admin', async () => {
    const calls = serve('admin');
    await screen.findByRole('region', { name: 'Minerals' });
    expect(screen.queryByRole('form', { name: 'Resource limits' })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('$');
    // The priority order names host logins and plan costs, so it is asked for only on Admin > Resources.
    for (const path of ['/energy/admin', '/energy/agent-priority'])
      expect(calls.map((call) => call.path)).not.toContain(path);
  });
});

it('dates a reading that came with no reset, since nothing else says how far to trust it', async () => {
  const observedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  const codex = { ...sources[0]!, id: 'codex:codex', label: 'Codex', usedPercent: 50, resetsAt: null, observedAt };
  serve('none', { ...baseView, sources: [codex] });
  const row = await screen.findByRole('group', { name: 'Codex' });
  expect(row).toHaveTextContent(/50%left.*Reset time unknown.*Reading 1\d min old/);
});

describe('energy limits and refusals', () => {
  it('treats blank as no limit and refuses anything that is not a dollar amount', () => {
    const blank = { day: '', week: '', month: '', voice: '', images: '' };
    expect(parseLimits({ ...blank, month: '0.5' })).toEqual({
      ...blank,
      day: null,
      week: null,
      voice: null,
      images: null,
      month: 500_000,
    });
    expect(parseLimits({ ...blank, day: '-1' })).toBeNull();
    expect(parseLimits({ ...blank, day: 'lots' })).toBeNull();
  });

  it('explains an Energy refusal in terms of the build', () => {
    expect(energyRefusalText('week')).toBe('This build exceeds the overall build budget this week.');
    expect(energyRefusalText(undefined)).toBeUndefined();
  });
});

describe('weekly job Energy', () => {
  it('uses the tightest interim job allowance for the launch ring', async () => {
    const { energyLeftPercent } = await import('./api');
    expect(
      energyLeftPercent({
        ...baseView,
        weeklyJobs: {
          newGames: { limit: 2, remaining: 1 },
          edits: { limit: 20, remaining: 2 },
          resetsAt: '2026-11-09T08:00:00.000Z',
        },
      }),
    ).toBe(10);
  });

  it('shows an exhausted zero limit and ignores unlimited job buckets', async () => {
    const { displayEnergyLevel, energyLeftPercent } = await import('./api');
    const weeklyJobs = {
      newGames: { limit: null, remaining: null },
      edits: { limit: 0, remaining: 0 },
      resetsAt: '2026-11-09T08:00:00.000Z',
    };
    expect(energyLeftPercent({ ...baseView, weeklyJobs })).toBe(0);
    expect(displayEnergyLevel({ ...baseView, weeklyJobs })).toBe('critical');
    expect(
      displayEnergyLevel({
        ...baseView,
        level: 'critical',
        weeklyJobs: { ...weeklyJobs, edits: { limit: 20, remaining: 20 } },
      }),
    ).toBe('critical');
    expect(energyLeftPercent({ ...baseView, weeklyJobs: { ...weeklyJobs, edits: weeklyJobs.newGames } })).toBeNull();
  });
});

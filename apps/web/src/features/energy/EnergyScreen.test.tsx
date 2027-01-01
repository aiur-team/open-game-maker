import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EnergyView } from '@ogm/contracts/browser';

import { queryClient } from '../../app/query';
import { energyRefusalText } from './api';
import { EnergyScreen } from './EnergyScreen';

const account = vi.hoisted(() => ({ role: 'none' as 'admin' | 'none' }));
vi.mock('../../lib/api/capability', () => ({ useCapability: () => ({ data: { platformRole: account.role } }) }));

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

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

function serve(role: 'admin' | 'none', view: EnergyView = baseView) {
  account.role = role;
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace('/api/v1', '');
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init.method ?? 'GET', path, body });
    if (path === '/energy/preference') return Response.json({ ...view, preference: body.preference });
    return Response.json(view);
  });
  vi.stubGlobal('fetch', fetch);
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <EnergyScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

describe('EnergyScreen', () => {
  it('says that it loads, and when it cannot', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <EnergyScreen />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText('Loading…')).toBeVisible();
    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent('Unavailable');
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
          <EnergyScreen />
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
});

describe('what is left', () => {
  it('shows Minerals and Gas each with its share and reset', async () => {
    serve('none', { ...baseView, sources, services: [{ service: 'voice', usedPercent: 46 }] });
    const both = await screen.findByRole('region', { name: 'Minerals and Gas' });
    // Codex is stale, so Claude's 47% is the Minerals reading.
    expect(both).toHaveTextContent(/Minerals47%Left this week · resets .*Gas80%Left · estimate/);
    expect(screen.getByRole('progressbar', { name: 'Minerals left' })).toHaveAttribute('aria-valuenow', '47');
    expect(screen.getByRole('progressbar', { name: 'Gas left' })).toHaveAttribute('aria-valuenow', '80');
    expect(document.body.textContent).toMatch(/Voice54% left/);
  });

  it('never asks for or shows dollars', async () => {
    const calls = serve('admin', { ...baseView, sources });
    await screen.findByText('Gas');
    expect(document.body.textContent).not.toContain('$');
    expect(calls.map(({ path }) => path)).not.toContain('/energy/admin');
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
    expect(await screen.findByRole('region', { name: 'Minerals and Gas' })).toHaveTextContent('MineralsUnknown');
    const { energyLeftPercent } = await import('./api');
    expect(energyLeftPercent(view)).toBeNull();
  });
});

describe('energy refusals', () => {
  it('explains an Energy refusal in terms of the build', () => {
    expect(energyRefusalText('week')).toBe('This build exceeds the overall build budget this week.');
    expect(energyRefusalText(undefined)).toBeUndefined();
  });
});

describe('weekly new games', () => {
  const weeklyJobs = { newGames: { limit: 2, remaining: 0 }, resetsAt: '2026-11-30T08:00:00.000Z' };

  it('counts the new games left this week and no edits', async () => {
    serve('none', { ...baseView, weeklyJobs: { ...weeklyJobs, newGames: { limit: 2, remaining: 1 } } });
    expect(await screen.findByText('1 of 2 left')).toBeVisible();
    expect(screen.queryByText(/^Edits/)).not.toBeInTheDocument();
  });

  it('rings what is left of Minerals and Gas together, however many new games are left', async () => {
    const { energyLeftPercent } = await import('./api');
    expect(energyLeftPercent({ ...baseView, sources, weeklyJobs })).toBe(64);
    expect(energyLeftPercent({ ...baseView, weeklyJobs })).toBeNull();
  });
});

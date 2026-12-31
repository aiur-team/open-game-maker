import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EnergyView } from '@ogm/contracts/browser';

import { queryClient } from '../../app/query';
import { energyRefusalText } from './api';
import { parseLimits } from './EnergyAdmin';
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
const reported = { resetsAt: null, basis: 'reported', observedAt: null, stale: false } as const;
const providers: EnergyView['sources'] = [
  { ...reported, id: 'openrouter', label: 'OpenRouter', usedPercent: 25 },
  { ...reported, id: 'elevenlabs', label: 'ElevenLabs', usedPercent: 60 },
];
const ledger = [
  { id: 'fal/ledger', provider: 'fal', unit: 'usd', used: 1, limit: 5, left: 4 },
  { id: 'openrouter/balance', provider: 'openrouter', unit: 'usd', used: 2.5, limit: 10, left: 7.5 },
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
    if (path === '/energy/admin') return Response.json({ ...view, resources: ledger });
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
  it('keeps Back available while resources load or fail', async () => {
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
  it('shows one meter for Minerals and Gas together, halfway between the two', async () => {
    serve('none', { ...baseView, sources });
    const both = await screen.findByRole('region', { name: 'Minerals and Gas' });
    // Codex is stale, so Claude's 47% is the Minerals reading; with 80% of Gas the two make 64%.
    expect(both).toHaveTextContent(/64%.*Minerals 47% · resets Nov 27.*Gas 80% · estimate/);
    expect(screen.getAllByRole('progressbar', { name: /Minerals|Gas/ })).toHaveLength(1);
    expect(screen.getByRole('progressbar', { name: 'Minerals and Gas remaining' })).toHaveAttribute(
      'aria-valuenow',
      '64',
    );
    expect(document.body.textContent).toMatch(/VoiceUnknown/);
  });

  it('shows what is left at OpenRouter and ElevenLabs, and says when a reading is missing', async () => {
    serve('none', { ...baseView, sources: providers });
    expect(await screen.findByRole('progressbar', { name: 'OpenRouter remaining' })).toHaveAttribute(
      'aria-valuenow',
      '75',
    );
    expect(screen.getByRole('progressbar', { name: 'ElevenLabs remaining' })).toHaveAttribute('aria-valuenow', '40');
    cleanup();
    queryClient.clear();
    serve('none');
    expect(await screen.findByText('OpenRouter')).toBeVisible();
    expect(document.body.textContent).toMatch(/OpenRouterUnknownElevenLabsUnknown/);
  });

  it('shows dollars to an admin', async () => {
    serve('admin', { ...baseView, sources: [...sources, ...providers] });
    expect(await screen.findByText(/\$4\.00 of \$5\.00 left/)).toBeVisible();
    expect(screen.getByText('$7.50 of $10.00 left')).toBeVisible();
  });

  it('never asks for or shows dollars to anyone else', async () => {
    const calls = serve('none', { ...baseView, sources: [...sources, ...providers] });
    await screen.findByText('OpenRouter');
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
    expect(await screen.findByRole('region', { name: 'Minerals and Gas' })).toHaveTextContent('Unknown');
    const { energyLeftPercent } = await import('./api');
    expect(energyLeftPercent(view)).toBeNull();
  });

  // The limits form moved to the admin dashboard (/admin/energy).
  it('keeps the limits form off the settings screen, even for an admin', async () => {
    serve('admin');
    await screen.findByRole('region', { name: 'Minerals and Gas' });
    expect(screen.queryByRole('form', { name: 'Resource limits' })).not.toBeInTheDocument();
  });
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

describe('weekly new games', () => {
  const weeklyJobs = { newGames: { limit: 2, remaining: 0 }, resetsAt: '2026-11-30T08:00:00.000Z' };

  it('counts the new games left this week and no edits', async () => {
    serve('none', { ...baseView, weeklyJobs: { ...weeklyJobs, newGames: { limit: 2, remaining: 1 } } });
    expect(await screen.findByText('1 / 2')).toBeVisible();
    expect(screen.queryByText(/^Edits/)).not.toBeInTheDocument();
  });

  it('rings what is left of Minerals and Gas together, however many new games are left', async () => {
    const { energyLeftPercent } = await import('./api');
    expect(energyLeftPercent({ ...baseView, sources, weeklyJobs })).toBe(64);
    expect(energyLeftPercent({ ...baseView, weeklyJobs })).toBeNull();
  });
});

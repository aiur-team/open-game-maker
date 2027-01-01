import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { conversationJobQueryKey } from '../../../features/build-chat/conversation';
import { gameJobsQueryKey, myJobsQueryKey } from '../../../features/build-chat/jobs';
import { clearViewAs, setViewAs } from '../../../lib/api/view-as';
import type { AdminBuild, AdminMe } from '../types';
import { BuildDetail } from './BuildDetail';

vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u_admin' }, session: { id: 's_build' } } }),
}));

const now = '2026-12-12T08:00:00Z';
const game = {
  id: 'g_moon',
  title: 'Moon Vault',
  ownerId: 'u_maker',
  visibility: 'private',
  delistedAt: null,
} as const;
const paused: AdminBuild['job'] = {
  id: 'j_moon',
  kind: 'feature',
  state: 'paused_budget',
  pausedReason: 'over_reservation',
  hardCapMicroUsd: 150_000,
  usageMicroUsd: 120_000,
  createdAt: now,
  updatedAt: now,
  terminalAt: null,
};

afterEach(() => {
  cleanup();
  clearViewAs();
  vi.unstubAllGlobals();
});

function renderBuild(role: AdminMe['platformRole'], failOnce = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const raiseCap = vi.fn((amountMicroUsd: number) => {
    if (failOnce) {
      failOnce = false;
      return Response.json({ error: 'slot_unavailable' }, { status: 409 });
    }
    job = { ...job, state: 'running', pausedReason: null, hardCapMicroUsd: amountMicroUsd };
    return Response.json(job);
  });
  let job = paused;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      switch (url) {
        case '/api/v1/me':
          return Response.json({ user: { id: 'u_admin' }, platformRole: role, capability: 'creator' });
        case '/api/v1/admin/builds':
          return Response.json({ builds: [{ job, game, member: { userId: 'u_maker', email: null }, retries: 0 }] });
        case '/api/v1/admin/games?includeDelisted=1':
          return Response.json({ games: [game] });
        case '/api/v1/admin/budget':
          return Response.json({ accounts: [] });
        case '/api/v1/admin/settings':
          return Response.json({ unitLabel: 'coins', microUsdPerUnit: 100_000 });
        case '/api/v1/analytics/builds/j_moon/timeline':
          return Response.json({
            jobId: paused.id,
            aiur: { usageMicroUsd: 120_000, phases: [], retries: 0 },
            activities: [],
            generatedAt: now,
          });
        case '/api/v1/jobs/j_moon/raise-cap':
          expect(init?.method).toBe('POST');
          return raiseCap(JSON.parse(String(init?.body)).amountMicroUsd);
        default:
          throw new Error(`Unexpected URL ${url}`);
      }
    }),
  );
  const invalidated = [myJobsQueryKey, gameJobsQueryKey(game.id), conversationJobQueryKey(paused.id)];
  invalidated.forEach((key) => client.setQueryData(key, paused, { updatedAt: Date.now() }));
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/settings/tools/builds/j_moon']}>
        <Routes>
          <Route path="/settings/tools/builds/:jobId" element={<BuildDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { client, invalidated, raiseCap };
}

it.each(['admin', 'maintainer'] as const)(
  'resumes the build after the attested %s raises its total cap',
  async (role) => {
    const { client, invalidated, raiseCap } = renderBuild(role);
    const save = await screen.findByRole('button', { name: 'Raise cap and resume' });
    const cap = screen.getByRole('textbox', { name: 'New build cap (coins)' });
    expect(cap).toHaveClass('ogm-glass-input');
    expect(save).toHaveClass('ogm-glass-button');
    expect(screen.getByText('Current cap 1.5 coins')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Paused: over reservation');

    fireEvent.change(cap, { target: { value: '1.5' } });
    expect(save).toBeDisabled();
    expect(raiseCap).not.toHaveBeenCalled();
    fireEvent.change(cap, { target: { value: '2.25' } });
    fireEvent.click(save);

    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(raiseCap).toHaveBeenCalledExactlyOnceWith(225_000);
    expect(screen.queryByRole('button', { name: 'Raise cap and resume' })).not.toBeInTheDocument();
    invalidated.forEach((key) => expect(client.getQueryState(key)?.isInvalidated).toBe(true));
  },
);

it.each(['none', 'qa'] as const)('shows the reason without offering a cap change to %s', async (role) => {
  const { raiseCap } = renderBuild(role);
  expect(await screen.findByRole('status')).toHaveTextContent('Paused: over reservation');
  expect(screen.queryByRole('button', { name: 'Raise cap and resume' })).not.toBeInTheDocument();
  expect(raiseCap).not.toHaveBeenCalled();
});

it('hides the control when an admin views the app as a creator', async () => {
  setViewAs('u_admin', 'creator');
  renderBuild('admin');
  expect(await screen.findByRole('status')).toHaveTextContent('Paused: over reservation');
  expect(screen.queryByRole('button', { name: 'Raise cap and resume' })).not.toBeInTheDocument();
});

it('leaves the reason and entered cap visible when the build cannot resume', async () => {
  const { raiseCap } = renderBuild('admin', true);
  const save = await screen.findByRole('button', { name: 'Raise cap and resume' });
  const cap = screen.getByRole('textbox', { name: 'New build cap (coins)' });
  fireEvent.change(cap, { target: { value: '2.25' } });
  fireEvent.click(save);

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t raise the build cap. Try again.');
  expect(cap).toHaveValue('2.25');
  expect(screen.getByRole('status')).toHaveTextContent('Paused: over reservation');
  fireEvent.click(save);
  await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  expect(raiseCap).toHaveBeenCalledTimes(2);
});

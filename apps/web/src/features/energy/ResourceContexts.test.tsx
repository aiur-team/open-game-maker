import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { EnergyScreen, type ResourcesContext } from './EnergyScreen';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'maker' }, session: { id: 'session' } } }),
}));

const share = { mineralsPercent: 4, gasPercent: null };
const game = {
  id: 'road',
  slug: 'forest-road',
  title: 'Forest Road',
  imageUrl: '/forest-road.webp',
  canReadActivity: true,
  ...share,
  active: [{ id: 'pines', ticketIds: ['9', '14'], title: 'Place pine trees', imageUrl: null, ...share }],
  previous: [{ id: 'bridge', ticketIds: ['8'], title: 'Build bridge', imageUrl: '/finished-bridge.webp', ...share }],
};
const readings = {
  meters: {
    minerals: { usedPercent: 62, resetsAt: '2026-12-17T09:00:00Z', period: 'Weekly', basis: 'reported' },
    gas: { usedPercent: 18, resetsAt: null, period: 'No scheduled reset', basis: 'estimate' },
  },
  attribution: {
    minerals: { basis: 'estimate', startsAt: '2026-12-10T09:00:00Z', resetsAt: '2026-12-17T09:00:00Z' },
    gas: { basis: 'unknown' },
    unassigned: { mineralsPercent: null, gasPercent: null },
  },
};
const asset = {
  kind: 'model',
  label: '3D models',
  count: 1,
  gasPercent: 9,
  items: [{ id: 'tower', label: 'Tower', detail: 'Forest Road · Dec 11', gasPercent: 9 }],
};
const admin = {
  ...readings,
  assets: [asset],
  players: [{ id: 'player-1', name: 'Casey', games: [game], ...share }],
  codingSources: [
    {
      id: 'codex/weekly',
      label: 'Codex',
      usedPercent: 38,
      resetsAt: '2026-12-17T09:00:00Z',
      period: 'Weekly',
      basis: 'reported',
    },
  ],
  gasSpend: { usedMicroUsd: 3_000_000, limitMicroUsd: 5_000_000 },
};
const projectedCodexSource = {
  id: 'codex/weekly',
  label: 'Codex',
  provider: 'codex',
  kind: 'subscription_window',
  unit: 'percent',
  basis: 'reported',
  freshness: 'fresh',
  used: 20,
  limit: 100,
  left: 80,
  projectedPercent: 20,
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderContext(context: ResourcesContext, tracker = false, games = [game]) {
  const requests: string[] = [];
  let unavailable = false;
  let falUsed = 3;
  let adminStatus = 200;
  let trackerStillReady = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
      const path = url.pathname;
      requests.push(path);
      if (path === '/api/v1/energy/resources/admin') return Response.json(admin);
      if (path === '/api/v1/energy/admin') {
        if (adminStatus !== 200) return Response.json({ error: 'unavailable' }, { status: adminStatus });
        return Response.json({
          resources: [
            projectedCodexSource,
            {
              id: 'fal/ledger',
              label: 'fal',
              provider: 'fal',
              unit: 'usd',
              basis: 'estimate',
              freshness: 'fresh',
              used: falUsed,
              limit: 5,
              left: 5 - falUsed,
            },
          ],
        });
      }
      if (path === `/api/v1/games/${game.id}/workers`) {
        return Response.json({
          workers: tracker
            ? [
                { ticket: '9', title: 'Place pine trees', state: 'in-progress', elapsedSeconds: 840 },
                { ticket: '10', title: 'Tracker-only task', state: 'in-progress' },
                {
                  ticket: '11',
                  title: 'Shipped tracker task',
                  state: 'in-progress',
                  trackerUpdatedAt: '2026-12-11T08:00:00Z',
                },
                { ticket: '12', title: 'Reopened tracker task', state: 'in-progress' },
                {
                  ticket: '15',
                  title: 'Restarted tracker task',
                  state: 'in-progress',
                  startedAt: '2026-12-11T10:00:00Z',
                },
                {
                  ticket: '16',
                  title: 'Reopened review task',
                  state: 'human-review',
                  trackerUpdatedAt: '2026-12-11T10:00:00Z',
                },
              ]
            : [],
        });
      }
      if (path === `/api/v1/games/${game.id}/tickets/completed`) {
        return Response.json({
          tickets: tracker
            ? [
                {
                  ticket: '8',
                  title: 'Build bridge',
                  outcome: 'Completed',
                  closedAt: '2026-12-11T09:00:00Z',
                  jobId: 'bridge',
                },
                { ticket: '11', title: 'Shipped tracker task', outcome: 'Completed', closedAt: '2026-12-11T09:00:00Z' },
                { ticket: '12', title: 'Earlier tracker task', outcome: 'Completed', closedAt: '2026-11-11T09:00:00Z' },
                {
                  ticket: '13',
                  title: 'Shipped child of cancelled build',
                  outcome: 'Completed',
                  closedAt: '2026-12-11T09:00:00Z',
                  jobId: 'cancelled-build',
                },
                {
                  ticket: '14',
                  title: 'Shipped child of active build',
                  outcome: 'Completed',
                  closedAt: '2026-12-11T09:00:00Z',
                  jobId: 'pines',
                },
                {
                  ticket: '15',
                  title: 'Earlier run of restarted task',
                  outcome: 'Completed',
                  closedAt: '2026-12-11T09:00:00Z',
                },
                {
                  ticket: '16',
                  title: 'Earlier run of reopened review task',
                  outcome: 'Completed',
                  closedAt: '2026-12-11T09:00:00Z',
                },
              ]
            : [],
        });
      }
      if (path === `/api/v1/games/${game.id}/review-rounds`) {
        const ticket = url.searchParams.get('historyTicket');
        if (tracker && ticket === '11' && !url.searchParams.has('activity')) {
          return Response.json({
            rounds: [{ ticket, verdict: 'approved', media: [{ kind: 'still', url: '/shipped-tracker-work.webp' }] }],
          });
        }
        return Response.json({
          rounds:
            tracker && trackerStillReady && (ticket === null || ticket === '10')
              ? [
                  {
                    ticket: '10',
                    media: [
                      { kind: 'still', role: 'target', url: '/reference-only.webp' },
                      { kind: 'still', url: '/tracker-work.webp' },
                    ],
                  },
                ]
              : [],
        });
      }
      if (path === '/api/v1/energy/resources' || path === `/api/v1/energy/resources/games/${game.id}`) {
        if (unavailable) return Response.json({ error: 'unavailable' }, { status: 503 });
        return Response.json({ ...readings, games });
      }
      return Response.json({ error: 'not_found' }, { status: 404 });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <EnergyScreen context={context} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return {
    requests,
    setFalUsed: (used: number) => {
      falUsed = used;
    },
    setAdminStatus: (status: number) => {
      adminStatus = status;
    },
    setTrackerStillReady: (ready: boolean) => {
      trackerStillReady = ready;
    },
    failRefresh: () => {
      unavailable = true;
      return client.invalidateQueries({ queryKey: ['resource-contexts'] });
    },
  };
}

it('keeps the shared meters visible while revealing shipped work for the editor game', async () => {
  const { requests } = renderContext({ kind: 'editor', gameId: game.id });
  const activeTask = (await screen.findByText('Place pine trees')).closest('.ogm-work-card');
  expect(screen.getByRole('list', { name: 'Active agents' })).toHaveClass('ogm-glass-rows');
  expect(activeTask).toHaveClass('ogm-work-card-illustrated');
  expect(activeTask?.querySelector('[data-work-card-gradient]')).toHaveAttribute('data-work-card-gradient', '3');
  expect(screen.getByText('This game, this period').parentElement).toHaveTextContent('4%');
  expect(screen.getByRole('heading', { name: 'Working now 1' })).toBeVisible();
  const minerals = screen.getByRole('region', { name: 'Minerals' });
  expect(minerals).toHaveTextContent('Weekly');
  expect(within(minerals).getByRole('progressbar', { name: 'Minerals used' })).toHaveAttribute('aria-valuenow', '62');
  expect(screen.queryByText('Build bridge')).not.toBeInTheDocument();
  const previous = screen.getByRole('button', { name: /^Previous work/ });
  fireEvent.click(previous);
  expect(previous).toHaveAttribute('aria-expanded', 'true');
  const shippedTask = screen.getByText('Build bridge').closest('.ogm-work-card');
  expect(shippedTask).toHaveClass('ogm-work-card-illustrated');
  expect(shippedTask?.querySelector('img[src="/finished-bridge.webp"]')).toBeVisible();
  expect(shippedTask?.querySelector('[data-work-card-gradient]')).toBeNull();
  fireEvent.error(shippedTask!.querySelector('img[src="/finished-bridge.webp"]')!);
  expect(shippedTask?.querySelector('img[src="/finished-bridge.webp"]')).toBeNull();
  expect(shippedTask).toHaveClass('ogm-work-card-illustrated');
  expect(shippedTask?.querySelector('[data-work-card-gradient]')).toBeVisible();
  expect(requests).toContain(`/api/v1/energy/resources/games/${game.id}`);
  expect(requests).not.toContain('/api/v1/energy/resources');
});

it('adds tracker-only work with unknown shares and deduplicates metered tasks', async () => {
  const { requests } = renderContext({ kind: 'games' }, true);
  const choice = await screen.findByRole('button', { name: /^Forest Road/ });
  expect(requests).not.toContain(`/api/v1/games/${game.id}/tickets/completed`);
  fireEvent.click(choice);
  const row = await screen.findByText('Tracker-only task');
  expect(within(row.closest('li')!).getByRole('img', { name: 'Minerals: Unknown' })).toBeVisible();
  await waitFor(() => expect(document.querySelector('img[src="/tracker-work.webp"]')).toBeVisible());
  expect(document.querySelector('img[src="/reference-only.webp"]')).not.toBeInTheDocument();
  expect(screen.getAllByText('Place pine trees')).toHaveLength(1);
  expect(within(screen.getByText('Place pine trees').closest('li')!).getByText('Working 14 min')).toBeVisible();
  const previous = await screen.findByRole('button', { name: 'Previous work (4)' });
  expect(screen.queryByText('Shipped tracker task')).not.toBeInTheDocument();
  expect(screen.getByText('Reopened tracker task')).toBeVisible();
  expect(screen.getByText('Restarted tracker task')).toBeVisible();
  expect(within(screen.getByRole('list', { name: 'Active agents' })).getByText('Reopened review task')).toBeVisible();
  fireEvent.click(previous);
  expect(await screen.findByText('Shipped tracker task')).toBeVisible();
  const shippedChild = await screen.findByText('Shipped child of cancelled build');
  expect(within(shippedChild.closest('li')!).getByRole('img', { name: 'Minerals: Unknown' })).toBeVisible();
  expect(shippedChild.closest('li')?.querySelector('[data-work-card-gradient]')).toHaveAttribute(
    'data-work-card-gradient',
    '11',
  );
  const shippedSibling = screen.getByText('Shipped child of active build');
  expect(within(shippedSibling.closest('li')!).getByRole('img', { name: 'Minerals: Unknown' })).toBeVisible();
  expect(shippedSibling.closest('li')?.querySelector('[data-work-card-gradient]')).toHaveAttribute(
    'data-work-card-gradient',
    '0',
  );
  expect(screen.getAllByText('Build bridge')).toHaveLength(1);
  expect(screen.queryByText('Earlier tracker task')).not.toBeInTheDocument();
  expect(screen.queryByText('Earlier run of restarted task')).not.toBeInTheDocument();
  expect(screen.queryByText('Earlier run of reopened review task')).not.toBeInTheDocument();
});

it('replaces the active gradient when a still arrives for the same tracker ticket', async () => {
  vi.useFakeTimers();
  const { setTrackerStillReady } = renderContext({ kind: 'editor', gameId: game.id }, true);
  setTrackerStillReady(false);
  await act(async () => vi.advanceTimersByTimeAsync(20));
  const row = screen.getByText('Tracker-only task').closest('li');
  expect(row?.querySelector('[data-work-card-gradient]')).toBeVisible();

  setTrackerStillReady(true);
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(row?.querySelector('img[src="/tracker-work.webp"]')).toBeVisible();
  expect(row?.querySelector('[data-work-card-gradient]')).toBeNull();
});

it.each([true, false])(
  'shows the still for an answered tracker ticket outside the review feed (activity=%s)',
  async (canReadActivity) => {
    renderContext({ kind: 'editor', gameId: game.id }, true, [{ ...game, canReadActivity }]);

    fireEvent.click(await screen.findByRole('button', { name: 'Previous work (4)' }));

    const task = await screen.findByText('Shipped tracker task');
    await waitFor(() =>
      expect(task.closest('li')?.querySelector('img[src="/shipped-tracker-work.webp"]')).toBeVisible(),
    );
  },
);

it('shows game covers and hides the work until a game is disclosed', async () => {
  renderContext({ kind: 'games' });
  const row = await screen.findByRole('button', { name: /^Forest Road/ });
  expect(row.querySelector('img')).toHaveAttribute('src', '/forest-road.webp');
  expect(screen.queryByText('Place pine trees')).not.toBeInTheDocument();
  fireEvent.click(row);
  expect(await screen.findByText('Place pine trees')).toBeVisible();
  expect(screen.queryByText('Build bridge')).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Games' })).not.toBeInTheDocument();
  const back = screen.getByRole('button', { name: 'All games' });
  expect(back).toHaveFocus();
  fireEvent.click(back);
  expect(screen.getByRole('button', { name: /^Forest Road/ })).toHaveFocus();
  expect(screen.queryByText('Place pine trees')).not.toBeInTheDocument();
});

it('keeps the games list visible with a default selection and changes the work pane on desktop', async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true })),
  );
  const second = { ...game, id: 'dusk-helm', title: 'Dusk Helm', active: [], previous: [] };
  renderContext({ kind: 'games' }, false, [game, second]);

  expect(await screen.findByText('Place pine trees')).toBeVisible();
  expect(screen.getByRole('button', { name: /^Forest Road/ })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('button', { name: 'All games' })).not.toBeInTheDocument();
  const dusk = screen.getByRole('button', { name: /^Dusk Helm/ });
  fireEvent.click(dusk);
  expect(dusk).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('heading', { name: 'Dusk Helm' })).toBeVisible();
  expect(screen.queryByText('Place pine trees')).not.toBeInTheDocument();
});

it('drills into player and asset usage with the admin endpoint', async () => {
  const { requests } = renderContext({ kind: 'admin' });
  fireEvent.click(await screen.findByRole('button', { name: /^Casey/ }));
  expect(screen.getByRole('region', { name: 'Gas' })).toHaveTextContent('$2.00 of $5.00 left');
  expect(screen.getByRole('button', { name: /^Forest Road/ })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
  fireEvent.click(screen.getByRole('button', { name: 'Assets' }));
  fireEvent.click(screen.getByRole('button', { name: /^3D models/ }));
  expect(screen.getByText('Tower')).toBeVisible();
  expect(screen.getByText('Forest Road · Dec 11')).toBeVisible();
  expect(requests).toContain('/api/v1/energy/resources/admin');
  expect(requests).not.toContain('/api/v1/energy/resources');
});

it('keeps focus on the selected Admin tab when entering or leaving Sources', async () => {
  renderContext({ kind: 'admin' });
  const sources = await screen.findByRole('button', { name: 'Sources' });
  sources.focus();
  fireEvent.click(sources);
  expect(screen.getByRole('button', { name: 'Sources' })).toHaveFocus();
  const minerals = await screen.findByRole('region', { name: 'Minerals sources' });
  expect(within(minerals).getByRole('progressbar', { name: 'Codex remaining' })).toHaveAttribute('aria-valuenow', '62');
  expect(minerals).toHaveTextContent('Weekly · measured');
  const assets = screen.getByRole('button', { name: 'Assets' });
  assets.focus();
  fireEvent.click(assets);
  expect(screen.getByRole('button', { name: 'Assets' })).toHaveFocus();
});

it('refreshes Sources, retaining readings for a temporary error and hiding them when access is lost', async () => {
  vi.useFakeTimers();
  const { setFalUsed, setAdminStatus } = renderContext({ kind: 'admin' });
  await act(() => vi.advanceTimersByTimeAsync(10));
  fireEvent.click(screen.getByRole('button', { name: 'Sources' }));
  await act(() => vi.advanceTimersByTimeAsync(10));
  const fal = within(screen.getByRole('region', { name: 'Gas sources' })).getByRole('progressbar', {
    name: 'fal remaining',
  });
  expect(fal).toHaveAttribute('aria-valuenow', '40');

  setFalUsed(4);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(fal).toHaveAttribute('aria-valuenow', '20');

  setAdminStatus(503);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(fal).toBeVisible();
  expect(screen.getByRole('link', { name: 'Limits and usage history' })).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('Showing the last source readings');

  setAdminStatus(403);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(fal).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Minerals sources' })).not.toBeInTheDocument();
  expect(screen.getByText('Not allowed')).toBeVisible();
});

it('shows measured Minerals and the history link if the first request for extra Sources fails', async () => {
  const { setAdminStatus } = renderContext({ kind: 'admin' });
  setAdminStatus(503);
  fireEvent.click(await screen.findByRole('button', { name: 'Sources' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Additional source readings unavailable');
  expect(screen.getByRole('progressbar', { name: 'Codex remaining' })).toHaveAttribute('aria-valuenow', '62');
  expect(screen.getByRole('link', { name: 'Limits and usage history' })).toBeVisible();
});

it('keeps expanded work and its last reading if a background refresh fails', async () => {
  const { failRefresh } = renderContext({ kind: 'editor', gameId: game.id });
  fireEvent.click(await screen.findByRole('button', { name: /^Previous work/ }));
  await act(failRefresh);
  expect(await screen.findByRole('status')).toHaveTextContent('Showing the last reading');
  expect(screen.getByText('Build bridge')).toBeVisible();
  expect(screen.getByRole('region', { name: 'Minerals' })).toHaveTextContent('62%');
});

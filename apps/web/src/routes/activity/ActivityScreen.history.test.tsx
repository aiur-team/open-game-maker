import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityScreen } from './ActivityScreen';

// #3789: the finished tasks can be late, old or missing. The page says so only when it has nothing else to show.
const server = vi.hoisted(() => ({ running: [] as object[], finished: async (): Promise<unknown> => undefined }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('../admin/api', () => ({
  useAdminMe: () => ({ attested: true, data: { capability: 'creator', platformRole: 'none' } }),
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<object>()),
  api: async (path: string) => {
    if (path === '/games') return { games: [{ id: 'own', title: 'Own', slug: 'own', ownerId: 'owner' }] };
    if (path.startsWith('/jobs')) return { jobs: [] };
    if (path.startsWith('/games/own/workers')) return { workers: server.running };
    if (path.startsWith('/games/own/tickets/completed')) return server.finished();
    if (path.startsWith('/games/own/tickets/')) return { media: [] };
    if (path.startsWith('/games/own/review-rounds')) return { rounds: [] };
    return { features: [] };
  },
}));

const running = { ticket: '12', title: 'Running task', state: 'in-progress', percent: null, etaSeconds: null };
const done = { ticket: '11', title: 'Finished task', closedAt: '2026-12-21T10:00:00Z', outcome: 'Completed', url: '' };
const never = () => new Promise<never>(() => {});
const failed = async () => {
  throw new Error('no answer');
};
const clients: QueryClient[] = [];

/** Opens the page and waits until only a request that never answers is left. */
async function open(tasks: object[], finished: () => Promise<unknown>, view = 'list') {
  Object.assign(server, { running: tasks, finished });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/all/activity?view=${view}`]}>
        <ActivityScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => {
    expect(client.getQueryState(['completed-tickets', 'owner', 'own'])).toBeDefined();
    expect(client.isFetching()).toBe(finished === never ? 1 : 0);
  });
}
const loading = () => screen.queryByText('Loading activity…');
const unavailable = () => screen.queryByRole('alert');

afterEach(() => {
  for (const client of clients.splice(0)) client.clear();
});

// The work runner calls a task that waits `queued`, aiur calls it `todo` (#3759).
it.each(['queued', 'todo'])('lists a task that is %s as waiting, not as working', async (state) => {
  await open([{ ...running, state }], async () => ({ tickets: [] }));
  expect(screen.getByRole('heading', { name: /^Next/u })).toBeVisible();
  expect(screen.getByText('Queued')).toBeVisible();
  expect(screen.queryByText('Working')).toBeNull();
});

// Kevin on #2598: "always show progress bars and percent. N/A if an error occurred".
it.each([
  ['nobody has reported', 'unknown', '0%'],
  ['could not be read', 'failed', 'N/A'],
])('shows a running task whose percent %s', async (_, source, shown) => {
  await open([{ ...running, source }], async () => ({ tickets: [] }));
  expect(screen.getByRole('button', { name: /Running task/ })).toHaveTextContent(`Running task${shown}Working`);
});

describe('Activity while finished tasks are missing', () => {
  it.each([
    ['late', never],
    ['failing', failed],
    ['unavailable', async () => ({ tickets: [], stale: true })],
  ])('shows current tasks and says nothing about %s finished ones', async (_, finished) => {
    await open([running], finished);
    expect(screen.getAllByText('Running task').length).toBeGreaterThan(0);
    expect(loading()).toBeNull();
    expect(unavailable()).toBeNull();
  });

  it.each(['kanban', 'gantt', 'build'])('is as quiet in the %s view', async (view) => {
    await open([running], never, view);
    expect(loading()).toBeNull();
  });

  it('says that finished tasks load when there is nothing else to show', async () => {
    await open([], never);
    expect(loading()).not.toBeNull();
    expect(unavailable()).toBeNull();
  });

  it('says that finished tasks failed when there is nothing else to show', async () => {
    await open([], failed);
    expect(loading()).toBeNull();
    expect(unavailable()).not.toBeNull();
  });

  it('shows the finished tasks last known while newer ones cannot be read', async () => {
    await open([], async () => ({ tickets: [done], stale: true }));
    expect(screen.getAllByText('Finished task').length).toBeGreaterThan(0);
    expect(unavailable()).toBeNull();
  });
});

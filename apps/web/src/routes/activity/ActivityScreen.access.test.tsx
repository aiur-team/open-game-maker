import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { ActivityScreen } from './ActivityScreen';

const game = (id: string) => ({ id, title: `Game ${id}`, slug: id, ownerId: 'owner' });
const server = vi.hoisted(() => ({ games: async (): Promise<unknown> => undefined }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('../admin/api', () => ({
  useAdminMe: () => ({ attested: true, data: { capability: 'creator', platformRole: 'none' } }),
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<object>()),
  api: async (path: string) => {
    if (path === '/games') return server.games();
    if (path.startsWith('/jobs')) return { jobs: [] };
    if (path.includes('/workers')) return { workers: [] };
    if (path.includes('/tickets/completed')) return { tickets: [] };
    if (path.includes('/review-rounds')) return { rounds: [] };
    return { features: [] };
  },
}));
const REFUSED = 'You don’t have access to this game.';
const NONE = 'No build order yet';

async function open(id: string, games: () => Promise<unknown>) {
  server.games = games;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/all/activity?view=build&game=${id}`]}>
        <ActivityScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(client.isFetching()).toBe(0));
  return client;
}

// It used to speak of the one game that was left, as if the asked one had no build order.
it('says that access is gone when the open game leaves the list, not that it has no build order', async () => {
  const client = await open('lost', async () => ({ games: [game('lost'), game('kept')] }));
  expect(screen.getByText(NONE)).toBeVisible();
  expect(screen.queryByText(REFUSED)).toBeNull();

  server.games = async () => ({ games: [game('kept')] });
  await act(() => client.refetchQueries());
  expect(await screen.findByText(REFUSED)).toBeVisible();
  expect(screen.queryByText(NONE)).toBeNull();
});

it('does not speak of access when the list of games could not be read', async () => {
  await open('kept', async () => {
    throw new Error('no answer');
  });
  expect(screen.queryByText(REFUSED)).toBeNull();
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BuildOrder } from './BuildOrder';
import { BuildPanel } from './BuildTracker';

vi.mock('./TicketConversation', () => ({
  TicketConversation: ({ ticket }: { ticket: { title: string } }) => <div>Chat: {ticket.title}</div>,
}));
// What the API answers for every game while aiur is off (OGM_AIUR_ENABLED).
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn().mockResolvedValue({ features: [], source: 'off' }),
}));
afterEach(cleanup);

const plannedCards = async () => within(await screen.findByRole('region', { name: 'Planned' })).getAllByRole('button');

it('shows the waiting tasks of a game without a build order, or says that nothing is scheduled', async () => {
  const open = vi.fn();
  const planned = [
    { key: 'game:7', ticket: '7', title: 'Fireflies', status: 'Parked', open },
    { key: 'game:8', ticket: '8', title: 'Lantern', status: 'Queued' },
  ];
  const client = new QueryClient();
  const view = (tasks: typeof planned) => (
    <QueryClientProvider client={client}>
      <BuildOrder gameId="game" creatorId="owner" activity={{ desktop: false }} planned={tasks} />
    </QueryClientProvider>
  );
  const { rerender } = render(view(planned));
  const cards = await plannedCards();
  expect(cards.map((card) => card.textContent)).toEqual([
    expect.stringMatching(/Fireflies.*Parked/u),
    expect.stringMatching(/Lantern.*Queued/u),
  ]);
  fireEvent.click(cards[0]!);
  expect(open).toHaveBeenCalledOnce();
  fireEvent.click(cards[1]!);
  expect(screen.getByText('Chat: Lantern')).toBeInTheDocument();
  rerender(view([]));
  expect(screen.getByText('Nothing scheduled.')).toBeInTheDocument();
  expect(screen.queryByText(/unavailable/u)).toBeNull();
});

it('shows the queued tasks of the menu’s Activity panel in the order they were filed', async () => {
  const task = (ticket: string, state: string) => ({
    ...{ ticket: `game:${ticket}`, title: `Task ${ticket}`, state },
    ...{ percent: null, etaSeconds: null },
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BuildPanel
        id="builds"
        gameId="game"
        creatorId="owner"
        workers={[task('12', 'queued'), task('11', 'in-progress'), task('9', 'queued')]}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Build order' }));
  const cards = await plannedCards();
  expect(cards.map((card) => card.textContent)).toEqual([
    expect.stringMatching(/Task 9.*Queued/u),
    expect.stringMatching(/Task 12.*Queued/u),
  ]);
  fireEvent.click(cards[0]!);
  expect(screen.getByText('Chat: Task 9')).toBeInTheDocument();
});

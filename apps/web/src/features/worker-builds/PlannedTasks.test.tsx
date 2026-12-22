import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BuildOrder } from './BuildOrder';
import { BuildPanel } from './BuildTracker';

const { answers } = vi.hoisted(() => ({ answers: new Map<string, () => Promise<object>>() }));
vi.mock('./TicketConversation', () => ({
  TicketConversation: ({ ticket }: { ticket: { title: string } }) => <div>Chat: {ticket.title}</div>,
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  // While aiur is off (OGM_AIUR_ENABLED), every game's build order is empty.
  api: (path: string) => answers.get(path)?.() ?? Promise.resolve({ features: [], source: 'off' }),
}));
afterEach(cleanup);

const plannedCards = async () => within(await screen.findByRole('region', { name: 'Planned' })).getAllByRole('button');

it('shows the waiting tasks of a game without a build order', async () => {
  const open = vi.fn();
  const tasks = [
    { key: 'game:7', ticket: '7', title: 'Fireflies', status: 'Parked', open },
    { key: 'game:8', ticket: '8', title: 'Lantern', status: 'Queued' },
  ];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BuildOrder gameId="game" creatorId="owner" planned={{ tasks, loading: false, error: false }} />
    </QueryClientProvider>,
  );
  const cards = await plannedCards();
  expect(cards.map((card) => card.textContent)).toEqual([
    expect.stringMatching(/Fireflies.*Parked/u),
    expect.stringMatching(/Lantern.*Queued/u),
  ]);
  expect(screen.queryByText(/unavailable/u)).toBeNull();
  fireEvent.click(cards[0]!);
  expect(open).toHaveBeenCalledOnce();
  fireEvent.click(cards[1]!);
  expect(screen.getByText('Chat: Lantern')).toBeInTheDocument();
});

it.each([
  { waiting: 'known', loading: false, error: false, panel: 'Nothing scheduled.', page: 'Nothing scheduled.' },
  { waiting: 'still loading', loading: true, error: false, panel: 'Loading…', page: undefined },
  { waiting: 'not to be had', loading: false, error: true, panel: 'Build order unavailable.', page: undefined },
])(
  'says that nothing is scheduled only once the tasks are known: $waiting',
  async ({ loading, error, panel, page }) => {
    // The build order itself has answered, so only the tasks decide what is said.
    const client = new QueryClient();
    client.setQueryData(['build-order-features', 'owner', 'game'], { features: [] });
    const show = (activity?: { desktop: boolean }) => (
      <QueryClientProvider client={client}>
        <BuildOrder gameId="game" creatorId="owner" planned={{ tasks: [], loading, error }} activity={activity} />
      </QueryClientProvider>
    );
    const said = () => [...document.querySelectorAll('p')].map((line) => line.textContent);
    const { rerender } = render(show());
    expect(said()).toEqual([panel]);
    // The Activity page around the view names what loads or failed itself.
    rerender(show({ desktop: true }));
    expect(said()).toEqual(page ? [page] : []);
  },
);

it('shows a parked and a queued task in the menu’s Activity panel, in the order they were filed', async () => {
  const task = (ticket: string, state: string) => ({ ticket, title: `Task ${ticket}`, state, percent: null });
  const workers = [task('12', 'queued'), task('11', 'in-progress'), task('9', 'parked')];
  answers.set('/games/game/workers?activity=1', () => Promise.resolve({ workers }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BuildPanel id="builds" gameId="game" creatorId="owner" workers={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Build order' }));
  const cards = await plannedCards();
  expect(cards.map((card) => card.textContent)).toEqual([
    expect.stringMatching(/Task 9.*Parked/u),
    expect.stringMatching(/Task 12.*Queued/u),
  ]);
  fireEvent.click(cards[0]!);
  expect(screen.getByText('Chat: Task 9')).toBeInTheDocument();
});

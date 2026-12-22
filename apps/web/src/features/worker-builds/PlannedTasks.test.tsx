import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BuildOrder } from './BuildOrder';
import { BuildPanel } from './BuildTracker';

const { feed } = vi.hoisted(() => ({ feed: vi.fn<() => Promise<object>>() }));
vi.mock('./TicketConversation', () => ({
  TicketConversation: ({ ticket }: { ticket: { title: string } }) => <div>Chat: {ticket.title}</div>,
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  // While aiur is off (OGM_AIUR_ENABLED), every game's build order is empty.
  api: (path: string) =>
    path === '/games/game/workers?activity=1' ? feed() : Promise.resolve({ features: [], source: 'off' }),
}));
afterEach(cleanup);

const plannedCards = async () => within(await screen.findByRole('region', { name: 'Planned' })).getAllByRole('button');
const lines = () => [...document.querySelectorAll('p')].map((line) => line.textContent);
/** Opens the build order from the menu's Activity panel, once the server has said that the game has none. */
function openPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['build-order-features', 'owner', 'game'], { features: [] });
  render(
    <QueryClientProvider client={client}>
      <BuildPanel id="builds" gameId="game" creatorId="owner" workers={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Build order' }));
  return client;
}

it('shows the waiting tasks that the Activity page gives, and says that nothing is scheduled only if so', async () => {
  const open = vi.fn();
  const tasks = [
    { key: 'game:7', ticket: '7', title: 'Fireflies', status: 'Parked', open },
    { key: 'game:8', ticket: '8', title: 'Lantern', status: 'Queued', open() {} },
  ];
  const client = new QueryClient();
  const view = (planned: { tasks: typeof tasks; known: boolean }) => (
    <QueryClientProvider client={client}>
      <BuildOrder gameId="game" creatorId="owner" presentation="activity" planned={planned} />
    </QueryClientProvider>
  );
  const { rerender } = render(view({ tasks, known: false }));
  const cards = await plannedCards();
  expect(cards.map((card) => card.textContent)).toEqual([
    expect.stringMatching(/Fireflies.*Parked/u),
    expect.stringMatching(/Lantern.*Queued/u),
  ]);
  fireEvent.click(cards[0]!);
  expect(open).toHaveBeenCalledOnce();
  // While tasks load or after they failed, the page says so itself.
  rerender(view({ tasks: [], known: false }));
  expect(lines()).toEqual([]);
  rerender(view({ tasks: [], known: true }));
  expect(lines()).toEqual(['Nothing scheduled.']);
});

it('shows a parked and a queued task in the menu’s Activity panel, in the order they were filed', async () => {
  const task = (ticket: string, state: string) => ({ ticket, title: `Task ${ticket}`, state, percent: null });
  feed.mockResolvedValue({ workers: [task('12', 'queued'), task('11', 'in-progress'), task('9', 'parked')] });
  const client = openPanel();
  const cards = await plannedCards();
  expect(cards.map((card) => card.textContent)).toEqual([
    expect.stringMatching(/Task 9.*Parked/u),
    expect.stringMatching(/Task 12.*Queued/u),
  ]);
  fireEvent.click(cards[0]!);
  expect(screen.getByText('Chat: Task 9')).toBeInTheDocument();
  // The task starts while its chat is open: the chat stays.
  feed.mockResolvedValue({ workers: [task('9', 'in-progress')] });
  await act(() => client.refetchQueries({ queryKey: ['game-workers'] }));
  expect(await screen.findByText('Nothing scheduled.')).toBeInTheDocument();
  expect(screen.getByText('Chat: Task 9')).toBeInTheDocument();
});

it.each([
  { says: 'Nothing scheduled.', tasks: 'there are none', answer: () => Promise.resolve({ workers: [] }) },
  { says: 'Loading…', tasks: 'they are loading', answer: () => new Promise<object>(() => {}) },
  { says: 'Build order unavailable.', tasks: 'they failed to load', answer: () => Promise.reject(new Error('down')) },
])('says "$says" in the panel when $tasks', async ({ says, answer }) => {
  feed.mockImplementation(answer);
  openPanel();
  expect(await screen.findByText(says)).toBeInTheDocument();
  expect(lines()).toEqual([says]);
});

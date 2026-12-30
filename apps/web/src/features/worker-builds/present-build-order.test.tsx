import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '../../lib/api/client';
import { BuildOrder } from './BuildOrder';
import { answer, MALFORMED, ORDERS } from './order-fixtures';

/* What today's view does with each case of #4797, on record before Aiur's comparison stands beside it. A test that says
   "hides" names something a creator is not told. */

vi.mock('./TicketConversation', () => ({ TicketConversation: () => null }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));

async function present(order: object, media?: Parameters<typeof BuildOrder>[0]['activityMedia'], gameId = 'game-a') {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith('/build-order') ? { features: [], plan: 'plan', source: 'off' } : order,
  );
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <BuildOrder gameId={gameId} creatorId="owner" presentation="activity" activityMedia={media} />
    </QueryClientProvider>,
  );
  await vi.waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  const cards = [...container.querySelectorAll('[data-build-ticket]')];
  return {
    container,
    steps: cards.map((card) => card.getAttribute('data-build-ticket')),
    card: (id: string) => cards.find((card) => card.getAttribute('data-build-ticket') === id)!,
    blocked: cards
      .filter((card) => card.querySelector('.ogm-work-card-blocked'))
      .map((card) => card.getAttribute('data-build-ticket')),
  };
}

it('shows step 10 as blocked by 11, but in wave order: hides that the creator ranked 10 first', async () => {
  const { steps, blocked } = await present(ORDERS['needs a later step']);
  expect(steps).toEqual(['11', '10']);
  expect(blocked).toEqual(['10']);
});

it('hides every step when one prerequisite is left out', async () => {
  const { steps } = await present(ORDERS['prerequisite left out']);
  expect(steps).toEqual([]);
  expect(screen.getByRole('alert')).toHaveTextContent('Build order unavailable.');
});

it('calls a step that is closed without proof closed, and hides that 10 rests on it', async () => {
  const { card, blocked } = await present(ORDERS['closed without proof']);
  expect(card('11')).toHaveTextContent('Closed');
  expect(blocked).toEqual([]);
});

it('shows both steps of a loop as ready to start and hides the loop', async () => {
  const { steps, blocked } = await present(ORDERS.loop);
  expect(steps).toEqual(['11', '10']);
  expect(blocked).toEqual([]);
});

it('looks the same after the creator changed the rank', async () => {
  const { steps } = await present(ORDERS['changed rank']);
  expect(steps).toEqual(['11', '10']);
});

it('hides the age of an old copy', async () => {
  const { container, steps } = await present(ORDERS['old copy']);
  expect(steps).toEqual(['11']);
  expect(container.querySelector('[role="status"], [role="alert"]')).toBeNull();
});

it('keeps the same ticket number of two games apart', async () => {
  const media = new Map([['game-b:11', { image: 'https://example.com/b.webp' }]]);
  const order = answer([{ id: '11', number: 11, title: 'Step 11', status: 'queued' }]);
  expect((await present(order, media, 'game-a')).container.querySelector('img')).toBeNull();
  expect((await present(order, media, 'game-b')).container.querySelector('img')).not.toBeNull();
});

it.each(Object.entries(MALFORMED))('refuses the whole answer with %s', async (_name, order) => {
  const { steps } = await present(order);
  expect(steps).toEqual([]);
  expect(screen.getByRole('alert')).toHaveTextContent('Build order unavailable.');
});

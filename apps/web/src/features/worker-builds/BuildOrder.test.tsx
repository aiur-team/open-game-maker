import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderReview } from '../../../vendor/aiur-build-order/src/index.js';
import { api } from '../../lib/api/client';
import { BuildOrder } from './BuildOrder';

vi.mock('./TicketConversation', () => ({
  TicketConversation: ({ ticket }: { ticket: { title: string } }) => <div>Chat: {ticket.title}</div>,
}));
vi.mock('../../lib/api/client', () => ({
  api: vi.fn((path: string) =>
    Promise.resolve(
      path.endsWith('/build-order')
        ? { features: ['roads'] }
        : {
            contract: 'aiur.build_order',
            contract_version: 1,
            build_order_id: 'roads',
            title: 'Roads',
            generated_at: '2026-12-01T00:00:00Z',
            sources: { pack: { status: 'unknown' }, tracker: { status: 'known' }, progress: { status: 'unknown' } },
            progress: { status: 'unknown' },
            epics: [],
            features: [],
            lanes: [],
            edges: [{ kind: 'depends_on', from: '10', to: '11' }],
            gates: [],
            waves: [
              { index: 1, label: 'Wave 1', tickets: ['11', '12'] },
              { index: 2, label: 'Wave 2', tickets: ['10', '11'] },
            ],
            critical_path: { status: 'unknown' },
            tickets: [
              { id: '10', number: 10, title: 'Road ticket', url: 'https://example.com/10', phase: 2, lane: 'setting' },
              { id: '11', number: 11, title: 'Other ticket' },
              { id: '12', number: 12, title: 'Art ticket', phase: 1, lane: 'art' },
            ],
          },
    ),
  ),
}));

it('loads a game feature and lets the creator return to activity', async () => {
  const back = vi.fn();
  const client = new QueryClient();
  const { container } = render(
    <QueryClientProvider client={client}>
      <BuildOrder gameId="game" creatorId="owner" onBack={back} />
    </QueryClientProvider>,
  );
  const link = await screen.findByRole('link', { name: /Road ticket/ }, { timeout: 30_000 });
  expect(screen.getByRole('heading', { name: 'Phase 2' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Phase unknown' })).toBeTruthy();
  expect(link.closest('[data-phase]')?.getAttribute('data-phase')).toBe('2');
  expect(link.closest('[data-lane]')?.getAttribute('data-lane')).toBe('setting');
  expect(
    screen
      .getByRole('link', { name: /Other ticket/ })
      .closest('[data-phase]')
      ?.getAttribute('data-phase'),
  ).toBe('unknown');
  const laneRows = [...container.querySelectorAll<HTMLElement>('.aiur-bo-phase-lane')].map((lane) => [
    lane.getAttribute('data-lane'),
    lane.style.getPropertyValue('--bo-lane-row'),
  ]);
  expect(laneRows).toEqual([
    ['art', '2'],
    ['setting', '3'],
    ['unknown', '4'],
  ]);
  expect(link.getAttribute('href')).toBe('#ticket-10');
  fireEvent.click(link);
  expect(screen.getByText('Chat: Road ticket')).toBeTruthy();
  await act(async () => {
    client
      .getQueryCache()
      .find({ queryKey: ['build-order', 'owner', 'game', 'roads'] })!
      .setState({
        status: 'error',
        error: new Error('Access revoked'),
      });
  });
  await waitFor(() => expect(screen.queryByRole('link', { name: /Road ticket/ })).toBeNull(), { timeout: 30_000 });
  expect(screen.queryByText('Chat: Road ticket')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('Build order unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Back to activity' }));
  expect(back).toHaveBeenCalledOnce();
}, 45_000);

it('drops a selected feature when it is no longer in the refreshed list', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['build-order-features', 'owner', 'game'], { features: ['roads', 'trees'] });
  render(
    <QueryClientProvider client={client}>
      <BuildOrder gameId="game" creatorId="owner" onBack={() => {}} />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('combobox', { name: 'Build order' }).parentElement).toHaveClass('ogm-glass-select');
  fireEvent.change(screen.getByRole('combobox', { name: 'Build order' }), { target: { value: 'trees' } });
  await waitFor(
    () => expect(api).toHaveBeenLastCalledWith('/games/game/build-order/trees', { signal: expect.any(AbortSignal) }),
    { timeout: 30_000 },
  );
  client.removeQueries({ queryKey: ['build-order', 'owner', 'game', 'roads'] });
  await act(async () => {
    client.setQueryData(['build-order-features', 'owner', 'game'], { features: ['roads', 'rivers'] });
  });
  await waitFor(
    () => expect(api).toHaveBeenLastCalledWith('/games/game/build-order/roads', { signal: expect.any(AbortSignal) }),
    { timeout: 30_000 },
  );
}, 45_000);

it.each([false, true])(
  'opens Activity wave tickets in visual order without dependency tags on desktop=%s',
  async (desktop) => {
    const client = new QueryClient();
    const { container } = render(
      <QueryClientProvider client={client}>
        <BuildOrder gameId="game" creatorId="owner" presentation="activity" activityDesktop={desktop} />
      </QueryClientProvider>,
    );
    const card = await screen.findByRole('button', { name: /Road ticket/ });
    expect(card.closest('[aria-label="Wave 2"]')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Wave 1' })).toBeInTheDocument();
    expect(container.querySelectorAll('[data-build-ticket="11"]')).toHaveLength(1);
    const panes = Array.from(container.querySelectorAll('.activity-build-path, .activity-build-graph'));
    expect(panes[0]).toHaveClass(desktop ? 'activity-build-graph' : 'activity-build-path');
    expect(container.querySelector('.build-order-connections')).toHaveAttribute('data-direction', 'vertical');
    expect(screen.queryByText(/^Needs$|^Blocks$/i)).not.toBeInTheDocument();
    fireEvent.click(card);
    expect(screen.getByText('Chat: Road ticket')).toBeInTheDocument();
  },
);

/* A task opens in the one shared window (Kevin 2026-12-22), so the map has no details panel of its own. The map is
   redrawn on every refresh; a keyboard user must not lose their place in it. */
it('keeps the opened task and the focus in the map while the plan refreshes', async () => {
  type Plan = { tickets: { number: number; title: string }[]; edges: { from: string; to: string }[] };
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <BuildOrder gameId="game" creatorId="owner" onBack={() => {}} />
    </QueryClientProvider>,
  );
  const refresh = (change: (plan: Plan) => Partial<Plan>) =>
    act(async () => {
      client.setQueryData<Plan>(
        ['build-order', 'owner', 'game', 'roads'],
        (plan) => plan && { ...plan, ...change(plan) },
      );
    });
  const link = await screen.findByRole('link', { name: /Road ticket/ }, { timeout: 30_000 });
  link.focus();
  fireEvent.click(link);
  expect(screen.getByText('Chat: Road ticket')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Road ticket' })).toBeNull();

  await refresh(({ tickets }) => ({
    tickets: tickets.map((ticket) => (ticket.number === 11 ? { ...ticket, title: 'Changed ticket' } : ticket)),
  }));
  await screen.findByRole('link', { name: /Changed ticket/ }, { timeout: 30_000 });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('link', { name: /Road ticket/ })), {
    timeout: 30_000,
  });
  expect(screen.getByText('Chat: Road ticket')).toBeTruthy();

  await refresh(({ tickets, edges }) => ({
    tickets: tickets.filter((ticket) => ticket.number !== 10),
    edges: edges.filter((edge) => edge.from !== '10' && edge.to !== '10'),
  }));
  await waitFor(() => expect(screen.queryByRole('link', { name: /Road ticket/ })).toBeNull(), { timeout: 30_000 });
  expect(screen.queryByText('Chat: Road ticket')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Back to activity' }));
}, 45_000);

it('renders known working counts and rejects nonnumeric status counts', () => {
  const document = {
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: 'roads',
    title: 'Roads',
    generated_at: '2026-12-01T00:00:00Z',
    sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } },
    progress: { status: 'known', by_status: { running: 3 } },
    epics: [],
    features: [],
    lanes: [],
    tickets: [],
    edges: [],
    gates: [],
    waves: [],
    critical_path: { status: 'unknown' },
  };
  expect(renderReview(document)).toContain('<b>3</b><span>Working</span>');
  expect(
    renderReview({
      ...document,
      progress: { status: 'known', by_status: { running: '<img src=x onerror=alert(1)>' } },
    }),
  ).not.toContain('<img');
});

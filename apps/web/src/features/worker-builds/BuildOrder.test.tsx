import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { renderReview } from '../../../vendor/aiur-build-order/src/index.js';
import { api, ApiError } from '../../lib/api/client';
import { BuildOrder } from './BuildOrder';
import { useBuildOrder } from './useBuildOrder';

vi.mock('./TicketConversation', () => ({
  TicketConversation: ({ ticket }: { ticket: { title: string } }) => <div>Chat: {ticket.title}</div>,
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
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
        error: new ApiError(403, null),
      });
  });
  await waitFor(() => expect(screen.queryByRole('link', { name: /Road ticket/ })).toBeNull(), { timeout: 30_000 });
  expect(screen.queryByText('Chat: Road ticket')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('Build order unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Back to activity' }));
  expect(back).toHaveBeenCalledOnce();
}, 45_000);

const nothingAnswers = (client: QueryClient) =>
  act(async () => {
    for (const query of client.getQueryCache().getAll())
      query.setState({ status: 'error', error: new TypeError('Failed to fetch') });
  });

it('keeps the plan and the chat opened from it while a refresh gets no answer', async () => {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <BuildOrder gameId="game" creatorId="owner" onBack={() => {}} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('link', { name: /Road ticket/ }, { timeout: 30_000 }));
  await nothingAnswers(client);
  expect(await screen.findByRole('alert')).toHaveTextContent('Build order unavailable');
  expect(screen.getByText('Chat: Road ticket')).toBeVisible();
  expect(screen.getByRole('link', { name: /Road ticket/ })).toBeVisible();
}, 45_000);

it('reads both the list and the plan again on Retry when neither got an answer', async () => {
  const client = new QueryClient();
  const { result } = renderHook(() => useBuildOrder('game', 'owner', undefined), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current.document?.title).toBe('Roads'), { timeout: 30_000 });
  await nothingAnswers(client);
  await waitFor(() => expect(result.current).toMatchObject({ error: true, document: { title: 'Roads' } }));
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.error).toBe(false));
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

// #3661: with aiur off no build order is published, and OGM lists a new game's plan itself. It starts as one parked task.
const listed = { features: [], plan: 'plan', source: 'off' };
const plan = (status: string) => ({
  contract: 'aiur.build_order',
  contract_version: 1,
  build_order_id: 'plan',
  title: 'Firefly Night',
  generated_at: '2026-12-21T00:00:00Z',
  sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } },
  progress: { status: 'known', total: 1, done: 0, open: 1, failed: 0, percent: 0, by_status: { running: 0 } },
  epics: [],
  features: [],
  lanes: [],
  edges: [],
  gates: [],
  waves: [{ index: 1, tickets: ['62'] }],
  critical_path: { status: 'unknown' },
  tickets: [{ id: '62', number: 62, title: 'First playable', status, wave: 1 }],
});

it('says a game without a plan has no build order yet, once it knows that', async () => {
  vi.mocked(api).mockResolvedValueOnce({ features: [], source: 'off' });
  onlineManager.setOnline(false);
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <BuildOrder gameId="game" creatorId="owner" presentation="activity" />
      </QueryClientProvider>,
    );
    expect(screen.queryByText('No build order yet')).toBeNull();
  } finally {
    act(() => onlineManager.setOnline(true));
  }
  expect(await screen.findByText('No build order yet')).toBeVisible();
  expect(screen.queryByText(/unavailable/)).toBeNull();
});

it('says it is loading, not nothing, while the connection is lost before the plan is read', async () => {
  vi.mocked(api).mockResolvedValueOnce(plan('queued'));
  const client = new QueryClient();
  // Activity's other views have read the list already.
  client.setQueryData(['build-order-features', 'owner', 'game'], listed);
  onlineManager.setOnline(false);
  try {
    render(
      <QueryClientProvider client={client}>
        <BuildOrder gameId="game" creatorId="owner" presentation="activity" />
      </QueryClientProvider>,
    );
    expect(screen.getByText('Loading…')).toBeVisible();
  } finally {
    act(() => onlineManager.setOnline(true));
  }
  expect(await screen.findByRole('button', { name: /First playable/ })).toBeVisible();
});

it('shows the one parked task of a plan, without an empty path', async () => {
  vi.mocked(api).mockResolvedValueOnce(listed).mockResolvedValueOnce(plan('planned'));
  // The plan's own status has no "parked", so the live state says it.
  const media = new Map([['game:62', { worker: { ticket: '62', state: 'parked' } }]]) as unknown as Parameters<
    typeof BuildOrder
  >[0]['activityMedia'];
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <BuildOrder gameId="game" creatorId="owner" presentation="activity" activityMedia={media} />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: /First playable/ })).toHaveTextContent('Parked');
  expect(container.querySelector('.activity-build-path')).toBeNull();
});

// Kevin on #2598: "always show progress bars and percent. N/A if an error occurred".
it.each([
  ['in-progress', 'unknown', '0%'],
  ['in-progress', 'failed', 'N/A'],
  ['human-review', 'unknown', '0%'],
] as const)('shows the bar of a task that is %s while its percent is %s', async (state, source, shown) => {
  vi.mocked(api).mockResolvedValueOnce(listed).mockResolvedValueOnce(plan('running'));
  const media = new Map([['game:62', { worker: { state, source, percent: null } }]]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BuildOrder gameId="game" creatorId="owner" presentation="activity" activityMedia={media} />
    </QueryClientProvider>,
  );
  const card = await screen.findByRole('button', { name: /First playable/ });
  expect(card.querySelector('.ogm-work-card-percent')).toHaveTextContent(shown);
  expect(card.querySelector('.ogm-glass-progress')).toHaveAttribute('aria-valuenow', '0');
});

it('mutes the old percent of a task in the build order', async () => {
  vi.mocked(api).mockResolvedValueOnce(listed).mockResolvedValueOnce(plan('running'));
  const media = new Map([['game:62', { worker: { state: 'in-progress', percent: 40, old: true } }]]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BuildOrder gameId="game" creatorId="owner" presentation="activity" activityMedia={media as never} />
    </QueryClientProvider>,
  );
  const card = await screen.findByRole('button', { name: /First playable/ });
  expect(card.querySelector('.ogm-work-card-percent')).toHaveAttribute('data-tone', 'wait');
});

// Activity.dc.html, `look`: a gradient keeps clear of the ticket's bar also on a card that shows none, but for a queued
// card in the computer's waves.
it.each([
  ['running', 'running', true, 'work', null],
  ['running', 'human-review', true, 'you', null],
  ['done', undefined, true, null, null],
  ['queued', undefined, true, 'work', null],
  ['queued', undefined, false, 'work', 'work'],
])(
  'keeps the gradients of a %s (%s) ticket clear of its bar, desktop=%s',
  async (status, state, desktop, path, wave) => {
    vi.mocked(api)
      .mockResolvedValueOnce(listed)
      .mockResolvedValueOnce({ ...plan(status), critical_path: { status: 'known', tickets: ['62'] } });
    const media = new Map([['game:62', { worker: { state, percent: 40 } }]]) as never;
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <BuildOrder
          gameId="game"
          creatorId="owner"
          presentation="activity"
          activityMedia={media}
          activityDesktop={desktop}
        />
      </QueryClientProvider>,
    );
    await screen.findAllByRole('button', { name: /First playable/ });
    const bar = (card: string) => container.querySelector(`${card} .ogm-work-card-media`)!.getAttribute('data-bar');
    expect(bar('.ogm-work-card-build-order-path')).toBe(path);
    expect(bar('.ogm-work-card-build-order-wave')).toBe(wave);
  },
);

it('follows a plan in Activity, from the first filed task to its next state', async () => {
  const mocked = vi.mocked(api).getMockImplementation()!;
  let builds: object = { features: [], source: 'off' };
  let status = 'queued';
  vi.mocked(api).mockImplementation(async (path) => (path.endsWith('/build-order') ? builds : plan(status)));
  vi.useFakeTimers();
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  try {
    const view = (presentation?: 'activity') =>
      render(
        <QueryClientProvider client={new QueryClient()}>
          <BuildOrder gameId="game" creatorId="owner" presentation={presentation} />
        </QueryClientProvider>,
      );
    const { unmount } = view('activity');
    await wait(100);
    expect(screen.getByText('No build order yet')).toBeVisible();
    builds = listed;
    await wait(30_000);
    expect(screen.getByRole('button', { name: /First playable/ })).toHaveTextContent('Queued');
    status = 'running';
    await wait(30_000);
    expect(screen.getByRole('button', { name: /First playable/ })).toHaveTextContent('Working');
    unmount();
    // The game menu's panel closes the chat it opened when a refresh fails, so it must not refresh by itself.
    view();
    await wait(100);
    expect(screen.getByRole('link', { name: /First playable/ })).toBeVisible();
    const reads = vi.mocked(api).mock.calls.length;
    await wait(60_000);
    expect(api).toHaveBeenCalledTimes(reads);
  } finally {
    vi.useRealTimers();
    vi.mocked(api).mockImplementation(mocked);
  }
});

it('gives the plan to Build order only, not to the views that count every task', async () => {
  vi.mocked(api).mockResolvedValueOnce(listed).mockResolvedValueOnce(plan('planned'));
  const client = new QueryClient();
  const { result } = renderHook(
    () => ({
      buildOrder: useBuildOrder('game', 'owner', undefined, { plan: true }),
      list: useBuildOrder('game', 'owner', undefined),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(result.current.buildOrder.document?.title).toBe('Firefly Night'));
  // Activity's List and Timeline head a game with its build order's totals, and the plan leaves other requests out.
  expect(result.current.list).toMatchObject({ available: [], document: undefined, loading: false, error: false });
});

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

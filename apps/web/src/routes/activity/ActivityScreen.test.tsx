import { destroy, init } from '@noriginmedia/norigin-spatial-navigation';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ActivityScreen } from './ActivityScreen';
import { openConversation } from '../../features/build-chat/conversation';
import { startGamepadPoller } from '../../lib/input/gamepad';
const state = vi.hoisted(() => ({
  capability: 'creator',
  admin: false,
  reviewGames: true,
  workerMedia: false,
  cancelled: false,
  completed: false,
  completedTicket: '21',
  completedAt: '2026-11-01T10:00:00Z',
  adminJobs: false,
  adminJobTicket: 13,
  closedJob: false,
  adminQuery: null as null | (() => Promise<unknown>),
  workCount: 1,
  workerState: undefined as string | undefined,
  workerActiveAt: undefined as string | undefined,
  workerReview: false,
  buildOrderState: undefined as 'loading' | 'error' | undefined,
  detailCount: 0,
  detailsError: false,
}));
const fetchApi = vi.hoisted(() => vi.fn(async () => ({ jobs: [] })));
const refetchQueries = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', async (actual) => ({ ...(await actual<object>()), api: fetchApi }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('../admin/api', () => ({
  useAdminMe: () => ({
    attested: true,
    data: { capability: state.capability, platformRole: state.admin ? 'admin' : 'none' },
  }),
}));
vi.mock('../../features/worker-builds/useAdminReviewGames', () => ({
  useAdminReviewGames: () => ({
    data: state.admin && state.reviewGames ? { games: [{ id: 'other', title: 'Other', ownerId: 'other' }] } : null,
  }),
}));
vi.mock('../../features/build-chat/jobs', () => ({
  useMyJobs: () => ({
    games: [{ id: 'own', title: 'Own', slug: 'own-game', ownerId: 'owner', live: true }],
    jobs: state.closedJob
      ? [{ id: 'own-closed', gameId: 'own', state: 'done', plan: { title: 'Finished conversation' } }]
      : [],
  }),
  isTerminal: (status: string) => ['done', 'failed', 'cancelled'].includes(status),
}));
vi.mock('../../features/build-chat/conversation', () => ({ openConversation: vi.fn() }));
vi.mock('../../features/worker-builds/useWorkers', () => ({
  useWorkers: (games: { id: string }[], _game: unknown, creator: string | undefined) => ({
    activity: creator
      ? games.flatMap((game) =>
          Array.from({ length: state.workCount }, (_, index) => ({
            gameId: game.id,
            worker: {
              ticket: String(12 + index),
              title: `${game.id} ticket`,
              percent: 50,
              state: state.workerState,
              activeAt: state.workerActiveAt,
              startedAt: '2026-11-01T12:00:00Z',
              elapsedSeconds: 3600,
            },
          })),
        )
      : [],
    error: false,
  }),
}));
vi.mock('../../features/worker-builds/usePastTickets', () => ({
  usePastTickets: () => ({
    tickets: state.cancelled
      ? [{ gameId: 'own', ticket: '20', title: 'Cancelled task', outcome: 'Cancelled' }]
      : state.completed
        ? [
            {
              gameId: 'own',
              ticket: state.completedTicket,
              title: 'Finished task',
              outcome: 'Completed',
              closedAt: state.completedAt,
            },
          ]
        : [],
  }),
}));
vi.mock('../../features/worker-builds/TicketConversation', () => ({
  TicketConversation: ({
    ticket,
    showArtifacts,
    jobs,
    onClose,
  }: {
    ticket: { gameId?: string; source?: string; daemon?: string; ticket: string; title: string };
    showArtifacts?: boolean;
    jobs?: { id: string }[];
    onClose(): void;
  }) => (
    <div role="dialog" aria-label={ticket.title} data-activity={showArtifacts} data-job={jobs?.[0]?.id}>
      {ticket.gameId ?? `${ticket.source}${ticket.daemon ? `:${ticket.daemon}` : ''}`}:{ticket.ticket}
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ refetchQueries }),
  useQueries: ({ queries }: { queries: Array<{ queryKey: string[] }> }) => {
    if (queries.some((query) => query.queryKey[0] === 'activity-ticket-detail')) state.detailCount = queries.length;
    return queries.map(({ queryKey: [key] }) => {
      if (key === 'activity-artifacts' && state.workerReview) {
        return { data: { rounds: [{ ticket: '12', media: [], question: 'Ready to review?' }] } };
      }
      if (key !== 'activity-ticket-detail') return {};
      if (state.detailsError) {
        return { isError: true, data: { media: [{ id: 'stale', kind: 'image', blobId: `sha256:${'b'.repeat(64)}` }] } };
      }
      if (!state.workerMedia) return {};
      return {
        data: {
          media: [
            {
              id: 'capture',
              kind: 'image',
              blobId: `sha256:${'a'.repeat(64)}`,
              capturedAt: '2026-11-01T12:00:00Z',
            },
          ],
        },
      };
    });
  },
  useQuery: (query: { queryKey: unknown[]; queryFn: () => Promise<unknown> }) => {
    if (query.queryKey[0] === 'build-order-features')
      return {
        isPending: Boolean(query.queryKey[2]) && state.buildOrderState === 'loading',
        isError: Boolean(query.queryKey[2]) && state.buildOrderState === 'error',
      };
    if (query.queryKey[0] === 'build-order') return {};
    if (query.queryKey[0] === 'activity-jobs') state.adminQuery = query.queryFn;
    return state.adminJobs
      ? {
          data: {
            jobs: [
              {
                id: 'other-job',
                gameId: 'other',
                aiurIssueNumber: state.adminJobTicket,
                state: 'running',
                plan: { title: 'Other conversation' },
              },
              ...(state.closedJob
                ? [{ id: 'other-closed', gameId: 'other', state: 'done', plan: { title: 'Finished conversation' } }]
                : []),
            ],
          },
        }
      : {};
  },
}));
describe('Activity', () => {
  it.each([
    { origin: 'Settings > Agents', routeState: { back: '/settings/agents' }, back: '/settings/agents' },
    { origin: 'the menu orb or the Games tracker', routeState: undefined, back: '/all' },
  ])('returns to $back when opened from $origin', ({ routeState, back }) => {
    function CurrentPath() {
      return <output aria-label="Current path">{useLocation().pathname}</output>;
    }
    render(
      <MemoryRouter initialEntries={[{ pathname: '/all/activity', search: '?ticket=own%2312', state: routeState }]}>
        <ActivityScreen />
        <CurrentPath />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Current path').textContent).toBe(back);
  });

  it.each([
    { from: { back: '/settings/agents' }, destination: 'Agents' },
    { from: undefined, destination: 'Games' },
  ])('keeps Back pointed to $destination after changing views', ({ from, destination }) => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/all/activity', state: from }]}>
        <Routes>
          <Route path="/all/activity" element={<ActivityScreen />} />
          <Route path="/all" element={<h1>Games</h1>} />
          <Route path="/settings/agents" element={<h1>Agents</h1>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: destination })).toBeInTheDocument();
  });
  it('keeps a view change when the game is also changed before the router rerenders', () => {
    render(
      <MemoryRouter initialEntries={['/all/activity?game=own&view=kanban']}>
        <ActivityScreen />
      </MemoryRouter>,
    );
    const list = screen.getByRole('button', { name: 'List' });
    const game = screen.getByRole('combobox', { name: /^Game$/ });
    expect(game).toHaveValue('own');
    act(() => {
      fireEvent.click(list);
      fireEvent.change(game, { target: { value: 'all' } });
    });
    expect(list).toHaveAttribute('aria-pressed', 'true');
    expect(game).toHaveValue('all');
  });

  it('switches between the list and board without losing access to a ticket', () => {
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    const board = screen.getByRole('region', { name: 'Activity board' });
    expect(within(board).getByRole('region', { name: 'In progress' })).toHaveTextContent('own ticket');
    fireEvent.click(screen.getByRole('button', { name: 'Backlog and Todo' }));
    expect(within(board).getByRole('region', { name: 'Backlog' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'In progress and In review' }));
    fireEvent.click(screen.getByRole('button', { name: /own ticket/i }));
    expect(screen.getByRole('dialog', { name: 'own ticket' })).toHaveAttribute('data-activity', 'true');
  });

  it.each(['list', 'kanban'])('opens a task that waits on a review from the %s view', (view) => {
    state.workerState = 'human-review';
    state.workerReview = true;
    try {
      render(
        <MemoryRouter initialEntries={[`/all/activity?view=${view}`]}>
          <ActivityScreen />
        </MemoryRouter>,
      );

      fireEvent.click(screen.getByRole('button', { name: /^own ticket/i }));
      expect(screen.getByRole('dialog', { name: 'own ticket' })).toHaveTextContent('own:12');
    } finally {
      state.workerState = undefined;
      state.workerReview = false;
    }
  });

  it('shows the desktop table and all Board columns without hiding access to a ticket', () => {
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches: media === '(min-width: 1000px)',
      addEventListener() {},
      removeEventListener() {},
    }));
    try {
      render(
        <MemoryRouter>
          <ActivityScreen />
        </MemoryRouter>,
      );
      const table = screen.getByRole('table', { name: 'Own activity' });
      expect(
        within(table)
          .getAllByRole('columnheader')
          .map((header) => header.getAttribute('aria-label') ?? header.textContent),
      ).toEqual(['Preview', '#', 'Task', 'State', 'Agent', 'Progress', 'Est']);
      expect(within(table).getByRole('progressbar', { name: 'own ticket progress' })).toHaveClass('ogm-progress-lg');
      const gradient = table.querySelector('[data-fallback]')?.getAttribute('data-fallback');
      expect(gradient).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Board' }));
      const board = screen.getByRole('region', { name: 'Activity board' });
      expect(
        within(board)
          .getAllByRole('region')
          .map((column) => column.getAttribute('aria-label')),
      ).toEqual(['Backlog', 'Todo', 'In progress', 'In review', 'Done']);
      expect(within(board).queryByRole('group', { name: 'Board columns' })).not.toBeInTheDocument();
      const ticket = within(board).getByRole('button', { name: /own ticket/i });
      expect(ticket.querySelector('[data-fallback]')).toHaveAttribute('data-fallback', gradient);
      fireEvent.click(ticket);
      expect(screen.getByRole('dialog', { name: 'own ticket' })).toHaveTextContent('own:12');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('says when a worker that tells no step was last active (#5195)', () => {
    state.workerActiveAt = new Date(Date.now() - 2 * 60_000).toISOString();
    try {
      render(
        <MemoryRouter initialEntries={['/all/activity?game=own']}>
          <ActivityScreen />
        </MemoryRouter>,
      );
      expect(screen.getByText('Working, last active 2 min. ago')).toBeInTheDocument();
    } finally {
      state.workerActiveAt = undefined;
    }
  });

  it.each([
    { workerState: 'ci-wait', label: 'Waiting for checks' },
    { workerState: 'error', label: 'Stopped' },
    { workerState: 'running', label: '' },
    { workerState: 'human-review', label: '' },
  ])('shows progress and the expected status for Board worker state $workerState', ({ workerState, label }) => {
    state.workerState = workerState;
    try {
      render(
        <MemoryRouter initialEntries={['/all/activity?view=kanban']}>
          <ActivityScreen />
        </MemoryRouter>,
      );
      if (workerState === 'error') fireEvent.click(screen.getByRole('button', { name: 'Backlog and Todo' }));
      expect(screen.getByRole('button', { name: /own ticket/i }).textContent).toBe(`own ticket50%${label}`);
    } finally {
      state.workerState = undefined;
    }
  });
  it('uses a controller to open tickets and reach Play in Board and Timeline', () => {
    const positions: Record<string, [number, number]> = {
      List: [20, 0],
      Board: [60, 0],
      Timeline: [100, 0],
      'own ticket, Working, 50%': [60, 65],
      'Timeline ticket': [100, 45],
      'Finished task, Done': [60, 34],
      'Play Finished task': [100, 90],
      'Backlog and Todo': [20, 128],
      'In progress and In review': [60, 128],
      Done: [100, 128],
    };
    const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const label = this.getAttribute('aria-label') ?? '';
      const name =
        this.classList.contains('activity-timeline-row') && label.startsWith('own ticket') ? 'Timeline ticket' : label;
      const [x, y] = positions[name] ?? [0, 0];
      return new DOMRect(x, y, 32, 32);
    });
    const pad = {
      index: 0,
      axes: [0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    };
    const getGamepads = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    let nextFrame: FrameRequestCallback;
    let time = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      nextFrame = callback;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    init({ shouldFocusDOMNode: true, useGetBoundingClientRect: true });
    const stop = startGamepadPoller();
    const press = (button: number) => {
      act(() => {
        pad.buttons[button] = { pressed: true, value: 1 };
        nextFrame((time += 16));
        pad.buttons[button] = { pressed: false, value: 0 };
        nextFrame((time += 16));
      });
    };

    state.completed = true;
    try {
      render(
        <MemoryRouter>
          <ActivityScreen />
        </MemoryRouter>,
      );
      expect(document.body).toHaveFocus();
      press(15); // D-pad right enters the view switch.
      expect(screen.getByRole('button', { name: 'List' })).toHaveFocus();
      press(15);
      expect(screen.getByRole('button', { name: 'Board' })).toHaveFocus();
      press(0); // A.
      expect(screen.getByRole('region', { name: 'Activity board' })).toBeInTheDocument();

      press(13); // The visible card is reachable before the pager. The nearer completed card is hidden.
      expect(screen.getByRole('button', { name: 'own ticket, Working, 50%' })).toHaveFocus();
      press(0);
      expect(screen.getByRole('dialog', { name: 'own ticket' })).toHaveTextContent('own:12');
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));

      press(13);
      expect(screen.getByRole('button', { name: 'In progress and In review' })).toHaveFocus();
      press(15);
      const later = screen.getByRole('button', { name: 'Done' });
      expect(later).toHaveFocus();
      press(0);
      expect(later).toHaveAttribute('aria-pressed', 'true');
      press(12); // D-pad up reaches Play after its column becomes visible.
      expect(screen.getByRole('link', { name: 'Play Finished task' })).toHaveFocus();

      press(12);
      expect(screen.getByRole('button', { name: 'Timeline' })).toHaveFocus();
      press(0);
      press(13);
      expect(screen.getByRole('button', { name: /^own ticket, Working/ })).toHaveFocus();
      press(0);
      expect(screen.getByRole('dialog', { name: 'own ticket' })).toHaveTextContent('own:12');
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      press(13);
      expect(screen.getByRole('link', { name: 'Play Finished task' })).toHaveFocus();
    } finally {
      state.completed = false;
      stop();
      destroy();
      bounds.mockRestore();
      vi.unstubAllGlobals();
      if (getGamepads) Object.defineProperty(navigator, 'getGamepads', getGamepads);
      else Reflect.deleteProperty(navigator, 'getGamepads');
    }
  });

  it('loads administrator job history using each visible game', async () => {
    state.admin = true;
    state.reviewGames = true;
    fetchApi.mockClear();
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    await state.adminQuery?.();
    expect(fetchApi).toHaveBeenCalledWith('/jobs?gameId=other', expect.anything());
  });
  it.each([false, true])('opens completed on-demand conversations for admin=%s', (admin) => {
    state.capability = 'creator';
    state.admin = admin;
    state.adminJobs = admin;
    state.closedJob = true;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    // Core #2423: Activity rows are the library's pressable row.
    expect(screen.getByRole('button', { name: /Finished conversation/ })).toHaveClass('ogm-glass-menu-item');
    fireEvent.click(screen.getByRole('button', { name: /Finished conversation/ }));
    expect(openConversation).toHaveBeenCalledWith(admin ? 'other-closed' : 'own-closed');
    state.closedJob = false;
    state.adminJobs = false;
  });
  it('opens the selected ticket conversation with its game identity', () => {
    state.capability = 'creator';
    state.admin = false;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /own ticket/i })).toHaveClass('ogm-glass-menu-item');
    fireEvent.click(screen.getByRole('button', { name: /own ticket/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent('own:12');
  }, 30_000);
  // #2275: a review card links straight to a ticket's Conversation.
  it.each([
    ['/all/activity?ticket=own%2312', 'own:12', 'own ticket'],
    ['/all/activity?ticket=own#12', 'own:12', 'own ticket'],
    ['/all/activity?ticket=core%232275', 'core:2275', '#2275'],
    ['/all/activity?ticket=core:pc%237', 'core:pc:7', '#7'],
  ])('opens the Conversation a link names: %s', (url, identity, title) => {
    state.capability = 'creator';
    state.admin = false;
    render(
      <MemoryRouter initialEntries={[url]}>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.getByRole('dialog', { name: title })).toHaveTextContent(identity);
  });
  it('closes a linked Conversation for good', () => {
    state.capability = 'creator';
    state.admin = false;
    render(
      <MemoryRouter initialEntries={['/all/activity?ticket=own%2312']}>
        <ActivityScreen />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('preserves the fragment of a linked Conversation when the view changes', () => {
    render(
      <MemoryRouter initialEntries={['/all/activity?ticket=own#12']}>
        <ActivityScreen />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(screen.getByRole('dialog', { name: 'own ticket' })).toHaveTextContent('own:12');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('ignores a link to a game the creator cannot see', () => {
    state.capability = 'creator';
    state.admin = false;
    render(
      <MemoryRouter initialEntries={['/all/activity?ticket=other%2312']}>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('shows the administrator the cross-game feed', () => {
    state.capability = 'creator';
    state.admin = true;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.getByText('other ticket')).toBeInTheDocument();
  });
  it('keeps a maintainer’s own games when the admin feed is unavailable', () => {
    state.capability = 'creator';
    state.admin = true;
    state.reviewGames = false;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.getByText('own ticket')).toBeInTheDocument();
    state.reviewGames = true;
  });
  it('keeps a cancelled ticket in history without calling it done', () => {
    state.capability = 'creator';
    state.admin = false;
    state.cancelled = true;
    state.workCount = 0;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.queryByText('Done')).not.toBeInTheDocument();
    state.cancelled = false;
    state.workCount = 1;
  });
  // Zero workers is said once: not also "no activity", "0 done" and "unavailable".
  it('says nothing is running in one line when there is no work', () => {
    state.capability = 'creator';
    state.admin = false;
    state.workCount = 0;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.getByText('Nothing running').closest('.ogm-glass-empty-state')).toBeVisible();
    expect(screen.queryByText(/0 done|no activity|unavailable/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    state.workCount = 1;
  });
  it('waits for the plan before showing an empty list and offers a retry if the plan fails', () => {
    state.capability = 'creator';
    state.admin = false;
    state.workCount = 0;
    state.buildOrderState = 'loading';
    refetchQueries.mockClear();
    const activity = () => (
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>
    );
    try {
      const { rerender } = render(activity());
      expect(screen.getByRole('status')).toHaveTextContent('Loading activity…');
      expect(screen.queryByText('Nothing running')).not.toBeInTheDocument();

      state.buildOrderState = 'error';
      rerender(activity());
      const error = screen.getByRole('alert');
      expect(error).toHaveTextContent('Some activity is unavailable');
      expect(screen.queryByText('Nothing running')).not.toBeInTheDocument();
      fireEvent.click(within(error).getByRole('button', { name: 'Retry' }));
      expect(refetchQueries).toHaveBeenCalledWith({ type: 'active' });
    } finally {
      state.workCount = 1;
      state.buildOrderState = undefined;
    }
  });
  it('uses a ticket’s still as the work card image', () => {
    state.capability = 'creator';
    state.admin = false;
    state.workerMedia = true;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    const card = screen.getByRole('button', { name: /own ticket/i });
    expect(card.querySelector('.ogm-work-card-media')).toHaveAttribute('src', `/blobs/sha256/${'a'.repeat(64)}`);
    state.workerMedia = false;
  });
  it('opens another creator’s on-demand conversation for an administrator', () => {
    state.capability = 'creator';
    state.admin = true;
    state.adminJobs = true;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Other conversation/ }));
    expect(openConversation).toHaveBeenCalledWith('other-job');
    state.adminJobs = false;
  });
  // The window gets the builds Activity knows, so a maintainer keeps the live chat of a task that is not theirs.
  it('opens the filed job’s task window from the deduplicated work card', () => {
    state.capability = 'creator';
    state.admin = true;
    state.adminJobs = true;
    state.adminJobTicket = 12;
    vi.mocked(openConversation).mockClear();
    try {
      render(
        <MemoryRouter>
          <ActivityScreen />
        </MemoryRouter>,
      );
      expect(screen.queryByRole('button', { name: /other conversation/i })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /other ticket/i }));
      expect(screen.getByRole('dialog', { name: 'other ticket' })).toHaveAttribute('data-job', 'other-job');
      expect(openConversation).not.toHaveBeenCalled();
    } finally {
      state.adminJobs = false;
      state.adminJobTicket = 13;
    }
  });
  it('loads ticket artifacts in bounded batches', () => {
    state.capability = 'creator';
    state.admin = false;
    state.workCount = 5;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(state.detailCount).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'More artifacts' }));
    expect(state.detailCount).toBe(5);
    state.workCount = 1;
  });
  it('reports unavailable ticket artifacts', () => {
    state.capability = 'creator';
    state.admin = false;
    state.detailsError = true;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Some activity is unavailable');
    expect(screen.queryByRole('img', { name: 'Ticket artifact' })).not.toBeInTheDocument();
    state.detailsError = false;
  });
  it('hides a foreign ticket conversation when administrator access is lost', () => {
    state.capability = 'creator';
    state.admin = true;
    const view = render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /other ticket/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent('other:12');
    state.admin = false;
    view.rerender(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('offers play for a completed ticket in a live game', () => {
    state.capability = 'creator';
    state.admin = false;
    state.completed = true;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    const play = screen.getByRole('link', { name: /^Play / });
    expect(play).toHaveAttribute('href', '/g/own');
    expect(play).not.toHaveTextContent(/\S/);
    state.completed = false;
  });

  it('keeps the completed ticket playable in Timeline when a later run starts', () => {
    state.completed = true;
    state.completedTicket = '12';
    try {
      render(
        <MemoryRouter initialEntries={['/all/activity?view=gantt']}>
          <ActivityScreen />
        </MemoryRouter>,
      );
      const timeline = within(screen.getByRole('region', { name: 'Activity timeline' }));
      expect(timeline.getByRole('button', { name: /^own ticket, Working/ })).toBeVisible();
      expect(timeline.getByRole('link', { name: 'Play Finished task' })).toHaveAttribute('href', '/g/own');
    } finally {
      state.completedTicket = '21';
      state.completed = false;
    }
  });

  it.each([
    { closedAt: '2026-11-01T14:00:00Z', title: 'Finished task', otherTitle: 'own ticket', column: 'Done' },
    { closedAt: '2026-11-01T10:00:00Z', title: 'own ticket', otherTitle: 'Finished task', column: 'In progress' },
  ])('puts an overlapping ticket only in $column in List and Board', ({ closedAt, title, otherTitle, column }) => {
    state.completed = true;
    state.completedTicket = '12';
    state.completedAt = closedAt;
    try {
      render(
        <MemoryRouter>
          <ActivityScreen />
        </MemoryRouter>,
      );
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.queryByText(otherTitle)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Board' }));
      if (column === 'Done') fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      const board = within(screen.getByRole('region', { name: 'Activity board' }));
      const current = within(board.getByRole('region', { name: column }));
      expect(current.getAllByRole('button')).toHaveLength(1);
      expect(current.getByText(title)).toBeInTheDocument();
      expect(board.queryByText(otherTitle)).not.toBeInTheDocument();
      if (column === 'Done') {
        expect(current.getByRole('link', { name: 'Play Finished task' })).toHaveAttribute('href', '/g/own');
      }
    } finally {
      state.completedAt = '2026-11-01T10:00:00Z';
      state.completedTicket = '21';
      state.completed = false;
    }
  });
  it('falls back to all games for an inaccessible game scope', () => {
    state.capability = 'creator';
    state.admin = false;
    render(
      <MemoryRouter initialEntries={['/all/activity?game=missing']}>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.getByText('own ticket')).toBeInTheDocument();
  });
  it('does not show activity to a player', () => {
    state.capability = 'player';
    state.admin = false;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/ticket/i)).not.toBeInTheDocument();
  });
});

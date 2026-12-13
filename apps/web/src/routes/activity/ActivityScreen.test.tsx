import { destroy, init } from '@noriginmedia/norigin-spatial-navigation';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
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
  closedJob: false,
  adminQuery: null as null | (() => Promise<unknown>),
  workCount: 1,
  otherWorkerState: undefined as string | undefined,
  detailCount: 0,
  detailsError: false,
}));
const fetchApi = vi.hoisted(() => vi.fn(async () => ({ jobs: [] })));
vi.mock('../../lib/api/client', () => ({ api: fetchApi }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('../admin/api', () => ({
  useAdminMe: () => ({
    attested: true,
    data: { capability: state.capability, platformRole: state.admin ? 'admin' : 'none' },
  }),
}));
vi.mock('../../features/worker-builds/useAdminReviewGames', () => ({
  useAdminReviewGames: () => ({
    data:
      state.admin && state.reviewGames
        ? {
            games: [
              { id: 'other', title: 'Other', ownerId: 'other' },
              { id: 'own', title: 'Own', ownerId: 'owner' },
            ],
          }
        : null,
  }),
}));
vi.mock('../../features/build-chat/jobs', () => ({
  useMyJobs: () => ({
    games: [{ id: 'own', title: 'Own', ownerId: 'owner', live: true }],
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
              state: game.id === 'other' ? state.otherWorkerState : undefined,
              percent: 50,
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
    onClose,
  }: {
    ticket: { gameId?: string; source?: string; daemon?: string; ticket: string; title: string };
    onClose(): void;
  }) => (
    <div role="dialog" aria-label={ticket.title}>
      {ticket.gameId ?? `${ticket.source}${ticket.daemon ? `:${ticket.daemon}` : ''}`}:{ticket.ticket}
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ refetchQueries: vi.fn() }),
  useQueries: ({ queries }: { queries: Array<{ queryKey: string[] }> }) => {
    if (queries.some((query) => query.queryKey[0] === 'activity-ticket-detail')) state.detailCount = queries.length;
    return queries.map((query) =>
      query.queryKey[0] === 'activity-ticket-detail' && state.detailsError
        ? { isError: true, data: { media: [{ id: 'stale', kind: 'image', blobId: `sha256:${'b'.repeat(64)}` }] } }
        : query.queryKey[0] === 'activity-ticket-detail' && state.workerMedia
          ? {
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
            }
          : {},
    );
  },
  useQuery: (query: { queryKey: unknown[]; queryFn: () => Promise<unknown> }) => {
    if (query.queryKey[0] === 'activity-jobs') state.adminQuery = query.queryFn;
    return state.adminJobs
      ? {
          data: {
            jobs: [
              {
                id: 'other-job',
                gameId: 'other',
                aiurIssueNumber: 12,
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
    { origin: 'the People directory', routeState: { fromAdmin: true }, back: '/admin' },
    { origin: 'the Games tracker', routeState: { activityBack: 'games' }, back: '/all' },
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

  it('switches between the list, status board and timed activity for the selected game', () => {
    state.capability = 'creator';
    state.admin = true;
    state.completed = true;
    state.otherWorkerState = 'error';
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );

    const view = within(screen.getByRole('group', { name: 'Activity view' }));
    expect(view.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(view.getByRole('button', { name: 'Board' }));
    const allGamesBoard = within(screen.getByRole('region', { name: 'Activity board' }));
    expect(allGamesBoard.getByRole('button', { name: /own ticket.*Own/ })).toBeInTheDocument();
    expect(
      within(allGamesBoard.getByRole('region', { name: 'Next' })).getByRole('button', {
        name: /other ticket.*Stopped.*Other/,
      }),
    ).toBeInTheDocument();
    fireEvent.click(view.getByRole('button', { name: 'Timeline' }));
    expect(screen.getByRole('button', { name: 'own ticket, Own, Working' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'other ticket, Other, Stopped' })).toBeInTheDocument();
    fireEvent.click(view.getByRole('button', { name: 'List' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Game' }), { target: { value: 'own' } });
    expect(screen.getByRole('button', { name: /own ticket/ })).toHaveTextContent('50%');
    expect(screen.queryByText('other ticket')).not.toBeInTheDocument();

    fireEvent.keyDown(view.getByRole('button', { name: 'Board' }), { key: 'Enter' });
    expect(view.getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'true');
    const board = within(screen.getByRole('region', { name: 'Activity board' }));
    expect(within(board.getByRole('region', { name: 'Working' })).getByText('own ticket')).toBeInTheDocument();
    expect(within(board.getByRole('region', { name: 'Completed' })).getByText('Finished task')).toBeInTheDocument();
    expect(board.queryByText('other ticket')).not.toBeInTheDocument();

    fireEvent.click(view.getByRole('button', { name: 'Timeline' }));
    const timeline = within(screen.getByRole('region', { name: 'Activity timeline' }));
    expect(timeline.getAllByRole('time').map((time) => time.getAttribute('datetime'))).toEqual([
      '2026-11-01T10:00:00.000Z',
      '2026-11-01T13:00:00.000Z',
    ]);
    expect(timeline.queryByText('other ticket')).not.toBeInTheDocument();
    fireEvent.click(timeline.getByRole('button', { name: /own ticket/ }));
    expect(screen.getByRole('dialog', { name: 'own ticket' })).toHaveTextContent('own:12');
    expect(timeline.getByRole('link', { name: 'Play Finished task' })).toHaveAttribute('href', '/g/own');
    state.completed = false;
    state.admin = false;
    state.otherWorkerState = undefined;
  });

  it('uses a controller to open tickets and reach Play in Board and Timeline', () => {
    const positions: Record<string, [number, number]> = {
      List: [20, 0],
      Board: [60, 0],
      Timeline: [100, 0],
      'own ticket, Working, 50%': [60, 65],
      'own ticket, Working': [100, 45],
      'Finished task, Done': [60, 34],
      'Play Finished task': [100, 90],
      'Needs you and Working': [60, 128],
      'Next and Completed': [100, 128],
    };
    const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const [x, y] = positions[this.getAttribute('aria-label') ?? ''] ?? [0, 0];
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
      expect(screen.getByRole('button', { name: 'Needs you and Working' })).toHaveFocus();
      press(15);
      const later = screen.getByRole('button', { name: 'Next and Completed' });
      expect(later).toHaveFocus();
      press(0);
      expect(later).toHaveAttribute('aria-pressed', 'true');
      press(12); // D-pad up reaches Play after its column becomes visible.
      expect(screen.getByRole('link', { name: 'Play Finished task' })).toHaveFocus();

      press(12);
      expect(screen.getByRole('button', { name: 'Timeline' })).toHaveFocus();
      press(0);
      press(13);
      expect(screen.getByRole('button', { name: 'own ticket, Working' })).toHaveFocus();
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
    expect(fetchApi).toHaveBeenCalledWith('/jobs?gameId=other');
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
  it('puts a game’s captures inside its card', () => {
    state.capability = 'creator';
    state.admin = false;
    state.workerMedia = true;
    render(
      <MemoryRouter>
        <ActivityScreen />
      </MemoryRouter>,
    );
    const card = screen.getByRole('region', { name: 'Own' });
    expect(card.querySelector('figure img')).toHaveAttribute('src', `/blobs/sha256/${'a'.repeat(64)}`);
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
    expect(screen.getByRole('link', { name: 'Play Finished task' })).toHaveAttribute('href', '/g/own');
    state.completed = false;
  });
  it('keeps the completed ticket playable in Timeline when a later run starts', () => {
    state.capability = 'creator';
    state.admin = false;
    state.completed = true;
    state.completedTicket = '12';
    try {
      render(
        <MemoryRouter>
          <ActivityScreen />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Timeline' }));
      const timeline = within(screen.getByRole('region', { name: 'Activity timeline' }));
      expect(timeline.getByRole('button', { name: 'own ticket, Working' })).toBeVisible();
      expect(timeline.getByRole('link', { name: 'Play Finished task' })).toHaveAttribute('href', '/g/own');
    } finally {
      state.completedTicket = '21';
      state.completed = false;
    }
  });
  it.each([
    { closedAt: '2026-11-01T14:00:00Z', currentColumn: 'Completed', otherColumn: 'Working' },
    { closedAt: '2026-11-01T10:00:00Z', currentColumn: 'Working', otherColumn: 'Completed' },
  ])(
    'puts an overlapping ticket only in $currentColumn in List and Board',
    ({ closedAt, currentColumn, otherColumn }) => {
      state.capability = 'creator';
      state.admin = false;
      state.completed = true;
      state.completedTicket = '12';
      state.completedAt = closedAt;
      try {
        render(
          <MemoryRouter>
            <ActivityScreen />
          </MemoryRouter>,
        );
        if (currentColumn === 'Completed') {
          expect(screen.queryByText('own ticket')).not.toBeInTheDocument();
          expect(screen.getByRole('link', { name: 'Play Finished task' })).toHaveAttribute('href', '/g/own');
        } else {
          expect(screen.getByText('own ticket')).toBeInTheDocument();
          expect(screen.queryByText('Finished task')).not.toBeInTheDocument();
        }
        fireEvent.click(screen.getByRole('button', { name: 'Board' }));
        const board = within(screen.getByRole('region', { name: 'Activity board' }));
        const current = within(board.getByRole('region', { name: currentColumn }));
        const other = within(board.getByRole('region', { name: otherColumn }));
        expect(current.getAllByRole('button')).toHaveLength(1);
        expect(other.queryByRole('button')).not.toBeInTheDocument();
        if (currentColumn === 'Completed') {
          expect(current.getByRole('link', { name: 'Play Finished task' })).toHaveAttribute('href', '/g/own');
        }
      } finally {
        state.completedAt = '2026-11-01T10:00:00Z';
        state.completedTicket = '21';
        state.completed = false;
      }
    },
  );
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

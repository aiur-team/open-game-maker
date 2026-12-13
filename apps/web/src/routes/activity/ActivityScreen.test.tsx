import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ActivityScreen } from './ActivityScreen';
import { openConversation } from '../../features/build-chat/conversation';

const state = vi.hoisted(() => ({
  capability: 'creator',
  admin: false,
  reviewGames: true,
  workerMedia: false,
  cancelled: false,
  completed: false,
  adminJobs: false,
  adminJobTicket: 13,
  closedJob: false,
  adminQuery: null as null | (() => Promise<unknown>),
  workCount: 1,
  workerState: undefined as string | undefined,
  workerReview: false,
  buildOrderState: undefined as 'loading' | 'error' | undefined,
  detailCount: 0,
  detailsError: false,
}));
const fetchApi = vi.hoisted(() => vi.fn(async () => ({ jobs: [] })));
const refetchQueries = vi.hoisted(() => vi.fn());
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
            worker: { ticket: String(12 + index), title: `${game.id} ticket`, percent: 50, state: state.workerState },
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
        ? [{ gameId: 'own', ticket: '21', title: 'Finished task', outcome: 'Completed' }]
        : [],
  }),
}));
vi.mock('../../features/worker-builds/TicketConversation', () => ({
  TicketConversation: ({
    ticket,
    initialTab,
    onClose,
  }: {
    ticket: { gameId?: string; source?: string; daemon?: string; ticket: string; title: string };
    initialTab?: string;
    onClose(): void;
  }) => (
    <div role="dialog" aria-label={ticket.title} data-initial-tab={initialTab}>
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
        isLoading: Boolean(query.queryKey[2]) && state.buildOrderState === 'loading',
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
    expect(screen.getByRole('dialog')).toHaveTextContent('own:12');
  });

  it.each(['list', 'kanban'])('opens the selected ticket’s reviews from the %s view', (view) => {
    state.workerState = 'human-review';
    state.workerReview = true;
    try {
      render(
        <MemoryRouter initialEntries={[`/all/activity?view=${view}`]}>
          <ActivityScreen />
        </MemoryRouter>,
      );

      fireEvent.click(screen.getByRole('button', { name: /^own ticket/i }));
      const conversation = screen.getByRole('dialog', { name: 'own ticket' });
      expect(conversation).toHaveTextContent('own:12');
      expect(conversation).toHaveAttribute('data-initial-tab', 'reviews');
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
      ).toEqual(['Preview', '#', 'Ticket', 'State', 'Agent', 'Progress', 'Est']);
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
      expect(screen.getByRole('dialog')).toHaveTextContent('own:12');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it.each([
    { workerState: 'ci-wait', label: 'Waiting for checks', showStatus: true },
    { workerState: 'error', label: 'Stopped', showStatus: true },
    { workerState: 'running', label: 'Working', showStatus: false },
    { workerState: 'human-review', label: 'Waiting on you', showStatus: false },
  ])(
    'shows progress and the expected status for Board worker state $workerState',
    ({ workerState, label, showStatus }) => {
      state.workerState = workerState;
      try {
        render(
          <MemoryRouter initialEntries={['/all/activity?view=kanban']}>
            <ActivityScreen />
          </MemoryRouter>,
        );
        const card = screen.getByRole('button', { name: /own ticket/i });
        expect(card).toHaveTextContent('50%');
        expect(card.textContent?.includes(label)).toBe(showStatus);
      } finally {
        state.workerState = undefined;
      }
    },
  );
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
  it('opens the filed job conversation from the deduplicated work card', () => {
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
      expect(openConversation).toHaveBeenCalledExactlyOnceWith('other-job');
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
    expect(screen.getByRole('link', { name: 'Play Finished task' })).toHaveAttribute('href', '/g/own');
    state.completed = false;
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

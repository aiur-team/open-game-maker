import { useMemo, useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { GameMenuProvider, useGameMenuControls } from './GameMenu';
import { StudioMenu } from './StudioMenu';
import { setUpdateOwner } from '../lib/notify/slice';

const games = [
  { id: 'g_helm', title: 'Dusk Helm', ownerId: 'u_kevin' },
  { id: 'g_blobs', title: 'Blobs', ownerId: 'u_kevin' },
];
const workerState = vi.hoisted(() => ({
  error: false,
  waiting: false,
  core: [] as Array<Record<string, unknown>>,
  questions: [] as Array<Record<string, unknown>>,
  sessions: [] as Array<Record<string, unknown>>,
  finished: [] as Array<{ ticket: string; title: string }>,
  dismiss: vi.fn(),
}));
const command = (game_id: string, title: string) => ({
  game_id,
  game_title: game_id,
  title,
  question: title,
  decision_id: `d_${game_id}`,
  ticket: '7',
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
});

vi.mock('../features/build-chat/jobs', () => ({
  isTerminal: () => false,
  useMyJobs: () => ({ jobs: [], active: [], games }),
  setJobPaused: vi.fn(),
}));
// Each game's daemon answers for its own game only, as the real hooks do per game.
vi.mock('../features/worker-builds/ReviewInbox', () => ({
  ReviewInbox: ({ initialCommand }: { initialCommand?: { title: string } }) => (
    <div role="dialog">Reviewing {initialCommand?.title}</div>
  ),
}));
vi.mock('../features/worker-builds/useWorkers', () => ({
  useWorkers: (tracked: { id: string }[]) => ({
    workers: tracked.map(({ id }) => ({
      ticket: `${id}:1`,
      title: `${id} build`,
      percent: 40,
      etaSeconds: null,
      state: workerState.waiting ? 'human-review' : 'in-progress',
    })),
    feeds: [],
    error: workerState.error,
    loading: false,
  }),
}));
vi.mock('../features/worker-builds/useAdminReviewGames', () => ({
  useAdminReviewGames: () => ({ data: undefined, isError: false, isLoading: false }),
}));
vi.mock('../features/worker-builds/useWorkerReviews', () => ({
  useWorkerReviews: () => ({ reviews: [], error: false, loading: false }),
}));
vi.mock('../features/worker-builds/useWorkerFinishes', () => ({
  useWorkerFinishes: () => ({ finished: workerState.finished, dismiss: workerState.dismiss }),
}));
vi.mock('../features/worker-builds/usePastTickets', () => ({
  usePastTickets: () => ({ tickets: [], error: false, loading: false }),
}));
vi.mock('../features/commands-inbox/commands', () => ({
  useCoreReviewCommands: () => ({
    commands: workerState.core,
    targets: [{ source: 'core', ticket: '900', title: 'Review the published blobs build' }],
    error: false,
    loading: false,
  }),
  useCreatorReviewCommands: () => ({
    commands: [command('g_helm', 'Helm sky'), command('g_blobs', 'Blobs colours'), ...workerState.questions],
    error: false,
    loading: false,
  }),
  useCreatorCommands: () => ({ commands: [], sessions: workerState.sessions }),
}));
vi.mock('../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u_kevin' } } }) }));
vi.mock('../routes/admin/api', () => ({
  useAdminMe: () => ({ data: { capability: 'creator', platformRole: 'none' }, attested: true }),
}));
vi.mock('../features/executor-thread/thread', () => ({
  closeThread: vi.fn(),
  openThread: vi.fn(),
  useThreadAccess: () => false,
  useThreadPolling: vi.fn(),
  useThreadStore: (select: (state: { open: boolean }) => boolean) => select({ open: false }),
  useNewestThreadText: () => undefined,
  useUnreadReplies: () => 0,
}));
vi.mock('../lib/sound', () => ({
  getVolume: () => 0.75,
  onChange: () => () => undefined,
  setMuted: vi.fn(),
  setVolume: vi.fn(),
  status: () => 'on',
}));

afterEach(() => {
  cleanup();
  setUpdateOwner(undefined);
  workerState.error = false;
  workerState.waiting = false;
  workerState.core = [];
  workerState.questions = [];
  workerState.sessions = [];
  workerState.finished = [];
  workerState.dismiss.mockReset();
});

function openBuilds(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const menu = screen.getByRole('button', { name: 'Menu' });
  const badge = menu.querySelector('.studio-menu-badge')?.textContent;
  fireEvent.click(menu);
  expect(document.getElementById(menu.getAttribute('aria-controls')!)).toHaveAttribute('role', 'dialog');
  const needsYou = screen.getByRole('region', { name: 'Tasks' });
  fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
  return { badge, needsYou, panel: screen.getByRole('region', { name: 'Activity' }) };
}

function openEditor(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const menu = screen.getByRole('button', { name: 'Menu' });
  const badge = menu.querySelector('.studio-menu-badge')?.textContent;
  fireEvent.click(menu);
  return { badge, dialog: screen.getByRole('dialog', { name: 'Menu' }) };
}

// Kevin (#1296): in Dusk Helm's editor the Builds panel listed Blobs, goblin-cellar and core review tickets, with a
// count and a hammer badge for every game. In a game the menu (#1326) shows that game's reviews and work only, and its
// badge counts only what is ready for review.
it("shows only the edited game's work, reviews and badge in its editor", () => {
  const { badge, dialog } = openEditor('/g/g_helm?mode=edit');
  // The menu's own Sound control is the only one: More must not carry a second (#2155).
  expect(within(dialog).queryByRole('button', { name: /^(Mute|Unmute)$/, hidden: true })).toBeNull();
  const review = within(dialog).getByRole('region', { name: 'Tasks' });
  fireEvent.click(within(review).getByRole('button', { name: /Tasks/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  fireEvent.pointerDown(list);
  expect(list).toBeVisible();
  expect(within(list).getByText('Helm sky')).toBeTruthy();
  expect(within(list).queryByText('Blobs colours')).toBeNull();
  expect(within(list).queryByText('Review the published blobs build')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Activity/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Build history' }));
  const work = screen.getByRole('region', { name: 'Activity' });
  expect(within(work).getByText('g_helm build')).toBeTruthy();
  expect(within(work).queryByText('g_blobs build')).toBeNull();
  expect(badge).toBe('1');
});

it('keeps every game and the core in the app-wide view', () => {
  const { panel, needsYou, badge } = openBuilds('/all');
  expect(badge).toBe('3');
  fireEvent.click(within(needsYou).getByRole('button', { name: /Tasks/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(within(list).getByText('Helm sky')).toBeTruthy();
  expect(within(list).getByText('Blobs colours')).toBeTruthy();
  expect(within(list).getByText('Review the published blobs build')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /builds? running/ })).toBeNull();
  fireEvent.click(within(list).getByRole('button', { name: /^Helm sky/ }));
  expect(screen.getByText('Reviewing Helm sky')).toBeVisible();
  expect(within(panel).getByText('g_blobs build')).toBeTruthy();
});

it('includes waiting tickets when their review media has not arrived', () => {
  workerState.waiting = true;
  const { needsYou, badge } = openBuilds('/all');
  expect(badge).toBe('5');
  fireEvent.click(within(needsYou).getByRole('button', { name: /Tasks, 5 open/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(within(list).getByText('g_helm build')).toBeVisible();
  expect(within(list).getByText('g_blobs build')).toBeVisible();
});

// A source that failed (a daemon or tracker read) leaves the creator what did load, with no failure wording.
it('keeps what loaded in the editor menu when a source failed', () => {
  workerState.error = true;
  const { dialog } = openEditor('/g/g_helm?mode=edit');
  const review = within(dialog).getByRole('region', { name: 'Tasks' });
  fireEvent.click(within(review).getByRole('button', { name: /Tasks/ }));
  expect(within(screen.getByRole('dialog', { name: 'Tasks' })).getByText('Helm sky')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Activity/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Build history' }));
  expect(within(screen.getByRole('region', { name: 'Activity' })).getByText('g_helm build')).toBeTruthy();
  expect(dialog.textContent).not.toMatch(/fail|error|unavailable/i);
});

it.each(['/all', '/g/g_helm?mode=edit'])('opens the global menu and bug composer on %s', (path) => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  const menu = screen.getByRole('dialog', { name: 'Menu' });
  fireEvent.click(within(menu).getByRole('button', { name: 'Report a bug' }));
  expect(within(menu).getByRole('textbox', { name: 'What went wrong?' })).toBeTruthy();
});

it('counts a review-only core command on the global menu', () => {
  workerState.core = [
    {
      source: 'core',
      decision_id: 'core-one',
      title: 'Core review',
      question: 'Core review?',
      ticket: '901',
      options: [],
    },
  ];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/all']}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const trigger = screen.getByRole('button', { name: 'Menu' });
  // Two game reviews, one core target and one core command; active builds are not reviews.
  expect(trigger.querySelector('.studio-menu-badge')).toHaveTextContent('4');
});

it('counts queued voice questions only through their grouped session', () => {
  workerState.questions = [
    { ...command('g_helm', 'Queued question'), decision_id: 'queued', text_only: true },
    { ...command('g_blobs', 'Below threshold'), decision_id: 'below', text_only: true },
  ];
  workerState.sessions = [{ game_id: 'g_helm', game_title: 'Dusk Helm', count: 5 }];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/all']}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const trigger = screen.getByRole('button', { name: 'Menu' });
  expect(trigger.querySelector('.studio-menu-badge')).toHaveTextContent('5');
  fireEvent.click(trigger);
  expect(screen.queryByText('Queued question')).toBeNull();
  expect(screen.queryByText('Below threshold')).toBeNull();
});

it('acknowledges finished builds when Activity is opened', () => {
  workerState.finished = [{ ticket: 'g_helm:42', title: 'Finished scene' }];
  workerState.dismiss.mockImplementation(() => {
    workerState.finished = [];
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/all']}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const initialCount = screen.getByRole('button', { name: 'Menu' }).querySelector('.studio-menu-badge')?.textContent;
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
  expect(workerState.dismiss).toHaveBeenCalledWith(['g_helm:42']);
  expect(screen.getByRole('region', { name: 'Activity' })).toHaveTextContent('Finished scene');
  fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
  expect(screen.getByRole('button', { name: 'Menu' }).querySelector('.studio-menu-badge')?.textContent).toBe(
    initialCount,
  );
});

it('shows a completed ticket once when its finish is acknowledged again', () => {
  workerState.finished = [{ ticket: 'g_helm:42', title: 'Finished scene' }];
  workerState.dismiss.mockImplementation(() => {});
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/all']}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
  expect(within(screen.getByRole('region', { name: 'Activity' })).getAllByText('Finished scene is ready')).toHaveLength(
    1,
  );
});

it('does not carry acknowledged completions into another game', () => {
  workerState.finished = [{ ticket: 'g_helm:42', title: 'Finished helm scene' }];
  workerState.dismiss.mockImplementation(() => {
    workerState.finished = [];
  });
  function SwitchGame() {
    const navigate = useNavigate();
    return <button onClick={() => navigate('/g/g_blobs')}>Switch game</button>;
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/g/g_helm']}>
        <GameMenuProvider>
          <StudioMenu />
          <SwitchGame />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: /^Activity/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Build history' }));
  expect(screen.getByText('Finished helm scene is ready')).toBeVisible();
  // Back out of the history, then out of the tool, to the menu's root.
  fireEvent.click(screen.getByRole('button', { name: 'Close activity' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'Switch game' }));
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: /^Activity/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Build history' }));
  expect(screen.queryByText('Finished helm scene is ready')).toBeNull();
});

function NullExtra() {
  return null;
}
function ExtraControls({ navigate }: { navigate?: () => void }) {
  const controls = useMemo(
    () => ({
      actions: [],
      extras: [
        <NullExtra key="room-members" />,
        ...(navigate
          ? [
              <button key="navigate" type="button" onClick={navigate}>
                Open version
              </button>,
            ]
          : []),
      ],
    }),
    [navigate],
  );
  useGameMenuControls(controls);
  return null;
}

function NavigatingControls() {
  const navigate = useNavigate();
  const go = useMemo(() => () => void navigate('/all'), [navigate]);
  return <ExtraControls navigate={go} />;
}

it('does not render labels or rows for unavailable game extras', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <GameMenuProvider>
          <StudioMenu />
          <ExtraControls />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  expect(screen.queryByText('room-members')).toBeNull();
});

it('closes the global menu when a game extra navigates', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/g/g_helm']}>
        <GameMenuProvider>
          <StudioMenu />
          <NavigatingControls />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('button', { name: 'Open version' }));
  expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull();
});

it('keeps game scope for a verified collaborator and clears it when edit access is lost', () => {
  function SharedEditor() {
    const [allowed, setAllowed] = useState(true);
    const controls = useMemo(
      () => ({ actions: [], extras: [], editorGameId: allowed ? 'g_shared' : undefined }),
      [allowed],
    );
    useGameMenuControls(controls);
    return <button onClick={() => setAllowed(false)}>Revoke edit</button>;
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/g/g_shared?mode=edit']}>
        <GameMenuProvider>
          <StudioMenu />
          <SharedEditor />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: /Tasks,/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(within(list).getByRole('button', { name: 'This game' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Revoke edit' }));
  expect(within(list).getByRole('button', { name: 'This game' })).toBeDisabled();
  expect(within(list).getByRole('button', { name: 'All games' })).toHaveAttribute('aria-pressed', 'true');
});

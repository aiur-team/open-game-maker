import { useMemo, useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { GameMenuProvider, useGameMenuControls } from './GameMenu';
import { StudioMenu } from './StudioMenu';
import { taskFixture } from './task-fixtures.testing';
import { useDock } from '../features/build-chat/dock';
import { buildChatJob } from '../features/build-chat/test-fixtures';
import { setUpdateOwner } from '../lib/notify/slice';

const games = [
  { id: 'g_00000000-0000-4000-8000-000000000001', title: 'Dusk Helm', ownerId: 'u_kevin' },
  { id: 'g_00000000-0000-4000-8000-000000000002', title: 'Blobs', ownerId: 'u_kevin' },
];
const workerState = vi.hoisted(() => ({
  error: false,
  waiting: false,
  core: [] as Array<Record<string, unknown>>,
  questions: [] as Array<Record<string, unknown>>,
  sessions: [] as Array<Record<string, unknown>>,
  finished: [] as Array<{ ticket: string; title: string }>,
  jobs: [] as Array<Record<string, unknown>>,
  dismiss: vi.fn(),
}));
const command = (game_id: string, title: string) => ({
  game_id,
  game_title: game_id,
  title,
  question: title,
  text_only: false,
  decision_id: `d_${game_id}`,
  ticket: '7',
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
});

vi.mock('../features/build-chat/jobs', () => ({
  isTerminal: () => false,
  useMyJobs: () => ({ jobs: workerState.jobs, active: [], games }),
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
    commands: [
      command('g_00000000-0000-4000-8000-000000000001', 'Helm sky'),
      command('g_00000000-0000-4000-8000-000000000002', 'Blobs colours'),
      ...workerState.questions,
    ],
    error: false,
    loading: false,
  }),
  useCreatorCommands: () => ({ commands: [], sessions: workerState.sessions }),
}));
vi.mock('../features/game-menu/useTasks', () => ({
  useTasks: (creatorId: string | undefined) => ({
    tasks: creatorId
      ? [
          command('g_00000000-0000-4000-8000-000000000001', 'Helm sky'),
          command('g_00000000-0000-4000-8000-000000000002', 'Blobs colours'),
          ...workerState.questions,
          ...workerState.core,
        ].map((item) =>
          taskFixture(
            item as Parameters<typeof taskFixture>[0],
            workerState.sessions.find((session) => session.game_id === item.game_id) as
              import('@ogm/contracts/browser').QuestionSession | undefined,
          ),
        )
      : [],
    loading: false,
    error: false,
    denied: !creatorId,
  }),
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
  workerState.jobs = [];
  workerState.dismiss.mockReset();
  useDock.getState().reset();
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
  const { badge, dialog } = openEditor('/g/g_00000000-0000-4000-8000-000000000001?mode=edit');
  // The menu's own Sound control is the only one: More must not carry a second (#2155).
  expect(within(dialog).queryByRole('button', { name: /^(Mute|Unmute)$/, hidden: true })).toBeNull();
  const review = within(dialog).getByRole('region', { name: 'Tasks' });
  fireEvent.click(within(review).getByRole('button', { name: /Requests/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  fireEvent.pointerDown(list);
  expect(list).toBeVisible();
  expect(document.querySelector('.studio-menu-button .studio-menu-badge')).toHaveTextContent('1');
  expect(within(list).getByText('Helm sky')).toBeTruthy();
  expect(within(list).queryByText('Blobs colours')).toBeNull();
  expect(within(list).queryByText('Review the published blobs build')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Activity/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Build history' }));
  const work = screen.getByRole('region', { name: 'Activity' });
  expect(within(work).getByText('g_00000000-0000-4000-8000-000000000001 build')).toBeTruthy();
  expect(within(work).queryByText('g_00000000-0000-4000-8000-000000000002 build')).toBeNull();
  expect(badge).toBe('1');
});

it('shows both games and leaves an unlinked core target out of Tasks', () => {
  const { panel, needsYou, badge } = openBuilds('/all');
  expect(badge).toBe('2');
  fireEvent.click(within(needsYou).getByRole('button', { name: /Requests/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(within(list).getByText('Helm sky')).toBeTruthy();
  expect(within(list).getByText('Blobs colours')).toBeTruthy();
  expect(within(list).queryByText('Review the published blobs build')).toBeNull();
  expect(screen.queryByRole('button', { name: /builds? running/ })).toBeNull();
  fireEvent.click(within(list).getByRole('button', { name: /^Helm sky/ }));
  expect(screen.getByText('Reviewing Helm sky')).toBeVisible();
  expect(within(panel).getByText('g_00000000-0000-4000-8000-000000000002 build')).toBeTruthy();
});

// The orange number is about other places (#2956): a chat over the page already shows its own task's requests.
it('leaves the requests of the chat on screen out of the number', () => {
  const job = buildChatJob({ id: 'j_helm', gameId: 'g_00000000-0000-4000-8000-000000000001', aiurIssueNumber: 7 });
  workerState.jobs = [job];
  useDock.getState().openChat(job.id, [job]);
  expect(openBuilds('/all').badge).toBe('1');
});

// In a game the first row holds that game's requests, so a second one leads to the others. Elsewhere the first has all.
it("adds a row for the other games' requests in a game only", () => {
  const { dialog } = openEditor('/all/activity');
  expect(within(dialog).getByRole('button', { name: 'Requests, 2 open' })).toBeVisible();
  expect(within(dialog).queryByRole('link', { name: /All games requests/ })).toBeNull();
  cleanup();
  const editor = openEditor('/g/g_00000000-0000-4000-8000-000000000001?mode=edit').dialog;
  expect(within(editor).getByRole('button', { name: 'Requests, 1 open' })).toBeVisible();
  expect(within(editor).getByRole('link', { name: /All games requests/ })).toHaveTextContent('1');
});

it('keeps waiting tickets without Commands in Activity rather than Tasks', () => {
  workerState.waiting = true;
  const { panel, needsYou, badge } = openBuilds('/all');
  expect(badge).toBe('2');
  expect(within(panel).getByText('g_00000000-0000-4000-8000-000000000001 build')).toBeVisible();
  expect(within(panel).getByText('g_00000000-0000-4000-8000-000000000002 build')).toBeVisible();
  fireEvent.click(within(needsYou).getByRole('button', { name: /Requests, 2 open/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(within(list).queryByText('g_00000000-0000-4000-8000-000000000001 build')).toBeNull();
  expect(within(list).queryByText('g_00000000-0000-4000-8000-000000000002 build')).toBeNull();
});

// A source that failed (a daemon or tracker read) leaves the creator what did load, with no failure wording.
it('keeps what loaded in the editor menu when a source failed', () => {
  workerState.error = true;
  const { dialog } = openEditor('/g/g_00000000-0000-4000-8000-000000000001?mode=edit');
  const review = within(dialog).getByRole('region', { name: 'Tasks' });
  fireEvent.click(within(review).getByRole('button', { name: /Requests/ }));
  expect(within(screen.getByRole('dialog', { name: 'Tasks' })).getByText('Helm sky')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Activity/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Build history' }));
  expect(
    within(screen.getByRole('region', { name: 'Activity' })).getByText('g_00000000-0000-4000-8000-000000000001 build'),
  ).toBeTruthy();
  expect(dialog.textContent).not.toMatch(/fail|error|unavailable/i);
});

it.each(['/all', '/g/g_00000000-0000-4000-8000-000000000001?mode=edit'])(
  'opens the global menu and bug composer on %s',
  (path) => {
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
  },
);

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
  // Two game Commands and one core Command; the unlinked core target stays out.
  expect(trigger.querySelector('.studio-menu-badge')).toHaveTextContent('3');
});

it('counts each queued question as a Command, not as a grouped session', () => {
  workerState.questions = [
    { ...command('g_00000000-0000-4000-8000-000000000001', 'Queued question'), decision_id: 'queued', text_only: true },
    { ...command('g_00000000-0000-4000-8000-000000000002', 'Below threshold'), decision_id: 'below', text_only: true },
  ];
  workerState.sessions = [{ game_id: 'g_00000000-0000-4000-8000-000000000001', game_title: 'Dusk Helm', count: 5 }];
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
  expect(trigger.querySelector('.studio-menu-badge')).toHaveTextContent('4');
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Requests, 4 open' }));
  expect(screen.getByRole('button', { name: /^Queued question.*task 7/i })).toBeVisible();
  expect(screen.getByRole('button', { name: /^Below threshold.*task 7/i })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Quick voice chat/ })).toBeNull();
});

it('acknowledges finished builds when Activity is opened', () => {
  workerState.finished = [{ ticket: 'g_00000000-0000-4000-8000-000000000001:42', title: 'Finished scene' }];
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
  expect(workerState.dismiss).toHaveBeenCalledWith(['g_00000000-0000-4000-8000-000000000001:42']);
  expect(screen.getByRole('region', { name: 'Activity' })).toHaveTextContent('Finished scene');
  fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
  expect(screen.getByRole('button', { name: 'Menu' }).querySelector('.studio-menu-badge')?.textContent).toBe(
    initialCount,
  );
});

it('shows a completed ticket once when its finish is acknowledged again', () => {
  workerState.finished = [{ ticket: 'g_00000000-0000-4000-8000-000000000001:42', title: 'Finished scene' }];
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
  workerState.finished = [{ ticket: 'g_00000000-0000-4000-8000-000000000001:42', title: 'Finished helm scene' }];
  workerState.dismiss.mockImplementation(() => {
    workerState.finished = [];
  });
  function SwitchGame() {
    const navigate = useNavigate();
    return <button onClick={() => navigate('/g/g_00000000-0000-4000-8000-000000000002')}>Switch game</button>;
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/g/g_00000000-0000-4000-8000-000000000001']}>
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
      <MemoryRouter initialEntries={['/g/g_00000000-0000-4000-8000-000000000001']}>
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
  fireEvent.click(screen.getByRole('button', { name: /Requests,/ }));
  const list = screen.getByRole('dialog', { name: 'Tasks' });
  expect(list).toHaveAttribute('data-task-scope', 'game');
  fireEvent.click(screen.getByRole('button', { name: 'Revoke edit' }));
  expect(screen.getByRole('dialog', { name: 'Tasks' })).toHaveAttribute('data-task-scope', 'all');
});

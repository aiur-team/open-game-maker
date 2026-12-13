import { useMemo, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameCommand } from '@ogm/contracts';
import type { EnergyView, GameManifest } from '@ogm/contracts/browser';
import { EditorChrome } from '../features/editor/EditorChrome';
import type { EditorSessionState } from '../features/editor/session';
import type { WorkerReview } from '../features/worker-builds/useWorkerReviews';
import { buildChatJob } from '../features/build-chat/test-fixtures';

import { useDeckDraft, useReviewDraft } from '../features/commands-inbox/drafts';
import { SettingsPage } from '../routes/settings/SettingsPage';
import { GameMenuProvider, useGameMenu, useGameMenuControls, type GameMenuControls } from './GameMenu';
import { StudioMenu } from './StudioMenu';
import { queryClient } from './query';
import { notifyState, pushUpdate, scopedUpdates, setUpdateOwner } from '../lib/notify/slice';

function TestStudioMenu() {
  return (
    <QueryClientProvider client={queryClient}>
      <GameMenuProvider>
        <StudioMenu />
      </GameMenuProvider>
    </QueryClientProvider>
  );
}

function TestPlayControls({ onEdit }: { onEdit(): void }) {
  const controls = useMemo(
    () => ({
      actions: [
        { id: 'games', label: 'Games', icon: 'games', onSelect: vi.fn() },
        { id: 'edit', label: 'Edit', icon: 'edit', onSelect: onEdit },
        { id: 'ask', label: 'Ask for a change', icon: 'speak', onSelect: vi.fn() },
      ],
      extras: [
        <button key="fork" className="menu-circle" type="button" aria-label="Fork">
          ↗
        </button>,
      ],
    }),
    [onEdit],
  );
  useGameMenuControls(controls);
  return null;
}

function PendingExtra() {
  const [pending, setPending] = useState(false);
  return (
    <button
      className="menu-circle"
      type="button"
      aria-label={pending ? 'Invite pending' : 'Invite'}
      disabled={pending}
      onClick={() => setPending(true)}
    >
      ↗
    </button>
  );
}

function TestPendingControls() {
  const controls = useMemo(
    () => ({
      actions: [],
      extras: [<PendingExtra key="invite" />],
    }),
    [],
  );
  useGameMenuControls(controls);
  return null;
}

function ThemedControls() {
  const controls = useMemo(
    /* An older build's manifest look, which the shell no longer reads: every game gets the same button (#1294). */
    () => ({ actions: [], extras: [], button: { colour: '#e02020', icon: 'pause' as const } }) as GameMenuControls,
    [],
  );
  useGameMenuControls(controls);
  return null;
}

function GameMenuScreen({ hideButton }: { hideButton: boolean }) {
  const controls = useMemo(() => ({ actions: [], extras: [], hideButton }), [hideButton]);
  useGameMenuControls(controls);
  return null;
}

function GlobalMenuState() {
  const { globalOpen } = useGameMenu();
  return <span data-testid="global-menu-state">{String(globalOpen)}</span>;
}

const state = vi.hoisted(() => ({
  admin: { data: { platformRole: 'none', capability: 'creator' }, attested: true } as {
    data?: { platformRole: 'maintainer' | 'admin' | 'none'; capability?: 'creator' | 'player' };
    attested?: boolean;
  },
  adminReviewGames: null as null | { games: { id: string; ownerId: string; title: string; slug: string | null }[] },
  jobs: {
    jobs: [] as TestJob[],
    active: [] as TestJob[],
    games: [] as Array<{ id: string; title: string; ownerId?: string; live?: boolean }>,
  },
  jobsLoading: false,
  workerReviews: [] as WorkerReview[],
  workerReviewsLoading: false,
  session: { data: null as { user: { id: string } } | null },
  decisions: [] as TestDecision[],
  reviewLoading: false,
  sessions: [] as Array<{ game_id: string; game_title: string; count: number }>,
  energy: { data: undefined as EnergyView | undefined },
  threadAccess: false,
  unreadReplies: 0,
  newestThreadText: undefined as string | undefined,
  workers: [] as Array<{
    ticket: string;
    title: string;
    percent: number | null;
    etaSeconds: number | null;
    state?: string;
    running?: boolean;
  }>,
}));

const sound = vi.hoisted(() => ({
  getVolume: vi.fn(() => 0.75),
  onChange: vi.fn(() => () => undefined),
  setMuted: vi.fn(),
  setVolume: vi.fn(),
  status: vi.fn(() => 'on' as const),
}));
const auth = vi.hoisted(() => ({ signOut: vi.fn() }));
const report = vi.hoisted(() => ({ sendReport: vi.fn() }));
const jobControls = vi.hoisted(() => ({ setJobPaused: vi.fn() }));
const workerHooks = vi.hoisted(() => ({ observed: vi.fn() }));
const thread = vi.hoisted(() => ({ openThread: vi.fn(), closeThread: vi.fn() }));

vi.mock('../features/build-chat/jobs', () => ({
  isTerminal: (value: string) => ['done', 'failed', 'cancelled'].includes(value),
  useMyJobs: () => ({ ...state.jobs, isLoading: state.jobsLoading }),
  setJobPaused: jobControls.setJobPaused,
}));
vi.mock('../features/worker-builds/useWorkers', () => ({
  useWorkers: (games: unknown) => {
    workerHooks.observed(games);
    return { workers: state.workers, feeds: [] };
  },
}));
vi.mock('../features/worker-builds/useAdminReviewGames', () => ({
  useAdminReviewGames: () => ({ data: state.adminReviewGames, isError: false, isLoading: false }),
}));
vi.mock('../features/worker-builds/useWorkerReviews', () => ({
  useWorkerReviews: () => ({ reviews: state.workerReviews, error: false, loading: state.workerReviewsLoading }),
}));
vi.mock('../features/worker-builds/usePastTickets', () => ({
  usePastTickets: () => ({ tickets: [], error: false, loading: false }),
}));
vi.mock('../features/build-chat/Chat', () => ({
  Chat: ({ jobId }: { jobId?: string }) => <p>conversation {jobId}</p>,
}));
vi.mock('../features/commands-inbox/commands', () => ({
  answerCommand: vi.fn(async () => undefined),
  useCoreReviewCommands: () => ({ commands: [], targets: [], error: false, loading: false }),
  useCreatorReviewCommands: (creatorId: string | undefined) => ({
    commands: creatorId ? state.decisions : [],
    error: false,
    loading: state.reviewLoading,
  }),
  useCreatorCommands: (creatorId: string | undefined) => ({
    commands: creatorId ? state.decisions : [],
    sessions: creatorId ? state.sessions : [],
  }),
}));
vi.mock('../features/commands-inbox/QuestionSession', () => ({
  QuestionSession: ({ session, creatorId }: { session: { game_title: string; count: number }; creatorId: string }) => (
    <div role="dialog" aria-label={`Voice chat ${session.game_title}`}>
      {creatorId} {session.count}
    </div>
  ),
}));
vi.mock('../features/executor-thread/thread', () => ({
  ...thread,
  useThreadAccess: (creatorId: string | undefined) => Boolean(creatorId) && state.threadAccess,
  useThreadPolling: () => undefined,
  useNewestThreadText: () => state.newestThreadText,
  useUnreadReplies: (creatorId: string | undefined) => (creatorId ? state.unreadReplies : 0),
}));
vi.mock('../features/executor-thread/ExecutorThread', () => ({ ExecutorThread: () => null }));
vi.mock('../lib/api/session', () => ({ useSession: () => state.session }));
vi.mock('../routes/games/useGames', () => ({ useGames: () => ({ data: [] }) }));
vi.mock('../lib/api/auth', () => auth);
vi.mock('../features/bug-report/send', () => report);
vi.mock('../lib/sound', () => sound);
vi.mock('../routes/admin/api', () => ({ useAdminMe: () => state.admin }));
vi.mock('../features/energy/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../features/energy/api')>()),
  useEnergy: () => state.energy,
}));

type TestDecision = {
  game_id: string;
  game_title: string;
  decision_id: string;
  review_round_id?: string;
  ticket?: string;
  command_id: string;
  job_id: string | null;
  title: string;
  summary?: string;
  question: string;
  blocking: boolean;
  text_only?: boolean;
  opened_at?: string;
  options: Array<{ id: string; label: string }>;
};

const decision = (id: string, overrides: Partial<TestDecision> = {}): TestDecision => ({
  game_id: 'game-blobs',
  game_title: 'Blobs',
  decision_id: id,
  command_id: id,
  job_id: null,
  title: `Question ${id}`,
  summary: `Topic ${id}`,
  question: `Which ${id}?`,
  blocking: false,
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
  ...overrides,
});

type TestJob = {
  id: string;
  gameId: string;
  branchId: string;
  state: 'queued' | 'running' | 'paused_budget' | 'done';
  stage?: 'queued_ogm' | 'building' | 'paused' | 'parked' | 'done';
  stageText?: string;
  progressPercent?: number;
  openRequestCount?: number;
  kind: 'new_game' | 'feature' | 'repair' | 'scope';
  plan: { title: string };
  aiurRepo?: string | null;
  aiurIssueNumber?: number | null;
  pausedReason?: 'over_reservation' | 'budget_exhausted' | 'admin' | null;
  updatedAt: string;
  terminalAt: string | null;
};

const runningJob = (overrides: Partial<TestJob> = {}): TestJob => ({
  id: 'job-1',
  gameId: 'game-1',
  branchId: 'main',
  state: 'running',
  stage: 'building',
  stageText: 'Building rooms',
  progressPercent: 42,
  openRequestCount: 0,
  kind: 'feature',
  plan: { title: 'Build the moon gate' },
  updatedAt: new Date().toISOString(),
  terminalAt: null,
  ...overrides,
});

afterEach(() => {
  cleanup();
  state.admin = { data: { platformRole: 'none', capability: 'creator' }, attested: true };
  state.adminReviewGames = null;
  state.jobs = { jobs: [], active: [], games: [] };
  state.jobsLoading = false;
  state.workerReviews = [];
  state.workerReviewsLoading = false;
  state.session = { data: null };
  state.decisions = [];
  state.reviewLoading = false;
  state.sessions = [];
  state.energy = { data: undefined };
  state.workers = [];
  state.threadAccess = false;
  state.unreadReplies = 0;
  state.newestThreadText = undefined;
  thread.openThread.mockReset();
  sound.setMuted.mockReset();
  sound.setVolume.mockReset();
  auth.signOut.mockReset();
  report.sendReport.mockReset();
  jobControls.setJobPaused.mockReset();
  workerHooks.observed.mockReset();
  vi.useRealTimers();
});

describe('StudioMenu', () => {
  it('keeps the menu open when a room is created and closes it when changing pages', () => {
    function Navigation() {
      const navigate = useNavigate();
      return (
        <>
          <button onClick={() => navigate('/g/game-1?room=room-1')}>Create room</button>
          <button onClick={() => navigate('/all')}>Leave game</button>
        </>
      );
    }
    render(
      <MemoryRouter initialEntries={['/g/game-1']}>
        <TestStudioMenu />
        <Navigation />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create room' }));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Leave game' }));
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
  });
  it('offers players only resume, leave game and report a bug', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'none', capability: 'player' }, attested: true };
    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const dialog = screen.getByRole('dialog', { name: 'Menu' });
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Resume', 'Report a bug']);
    expect(within(dialog).getByRole('link', { name: 'Leave game' })).toHaveAttribute('href', '/all');
    expect(within(dialog).queryByRole('button', { name: 'Activity' })).not.toBeInTheDocument();
    // Core #2423: the play menu's actions are library buttons (a router link carries the button's classes).
    expect(within(dialog).getByRole('button', { name: 'Resume' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
    expect(within(dialog).getByRole('link', { name: 'Leave game' })).toHaveClass('ogm-glass-button', 'ogm-size-lg');
    expect(within(dialog).getByRole('button', { name: 'Report a bug' })).toHaveClass('ogm-glass-button');
  });

  it('shows the full menu to an admin with player capability', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'none', capability: 'player' }, attested: true };
    const view = renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('button', { name: 'Resume' })).toBeVisible();
    state.admin = { data: { platformRole: 'admin', capability: 'player' }, attested: true };
    view.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(
      within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('button', { name: 'Activity' }),
    ).toBeVisible();
  });

  it('opens the editor menu when the game screen verifies ownership but jobs have not loaded', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'none', capability: 'creator' }, attested: true };
    function VerifiedEditor() {
      const controls = useMemo(() => ({ actions: [], extras: [], editorGameId: 'game-1' }), []);
      useGameMenuControls(controls);
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/g/game-1?mode=edit']}>
        <QueryClientProvider client={queryClient}>
          <GameMenuProvider>
            <StudioMenu />
            <VerifiedEditor />
          </GameMenuProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  });

  it.each(['/g/game-1', '/g/game-1/'])('keeps the %s inspector open after a picker catalogue visit', (editorPath) => {
    const edit = `${editorPath}?mode=edit`;
    const returnTo = '/g/game-1?mode=edit&assetPicker=scene.music';
    const catalogue = `/g/game-1/assets?${new URLSearchParams({ add: '1', mode: 'edit', returnTo })}`;
    function Destinations() {
      const navigate = useNavigate();
      return (
        <>
          <button onClick={() => navigate(catalogue)}>Open catalogue</button>
          <button onClick={() => navigate(returnTo)}>Return to picker</button>
          <button onClick={() => navigate('/g/game-2?mode=edit')}>Open another game</button>
        </>
      );
    }
    render(
      <MemoryRouter initialEntries={[edit]}>
        <TestStudioMenu />
        <Destinations />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    openMore();
    const back = within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('button', { name: 'Back' });
    const tools = document.getElementById('studio-editor-tools');
    expect(back).toBeVisible();
    expect(tools).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Open catalogue' }));
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
    expect(tools).not.toBeVisible();

    const returnButton = screen.getByRole('button', { name: 'Return to picker' });
    returnButton.focus();
    fireEvent.click(returnButton);
    expect(back).toBeVisible();
    expect(tools).toBeVisible();
    expect(returnButton).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Open another game' }));
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
  });

  it.each([
    ['player', 'user-1', true],
    ['creator', 'another-owner', true],
    ['creator', 'user-1', false],
  ] as const)('keeps editor actions private for %s without verified ownership', (capability, ownerId, attested) => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'none', capability }, attested };
    state.jobs.games = [{ id: 'game-1', title: 'Game', ownerId }];
    renderMenu('/g/game-1?mode=edit');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Versions/ })).not.toBeInTheDocument();
  });

  // Publish and roll back confirm in a dialog outside the menu; tapping it must not unmount it with the menu.
  it('stays open while a version dialog is used', () => {
    renderMenu('/g/game-1?mode=edit');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const backdrop = document.body.appendChild(document.createElement('div'));
    backdrop.className = 'versioning-dialog-backdrop';
    fireEvent.pointerDown(backdrop);
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    backdrop.remove();
  });

  it('hides cached creator work while the current session is awaiting attestation', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'none', capability: 'creator' }, attested: false };
    state.decisions = [decision('private')];
    const job = {
      ...buildChatJob({ creatorId: 'user-1', state: 'done' }),
      state: 'done' as const,
      stage: 'done' as const,
    };
    state.jobs = { jobs: [job], active: [], games: [{ id: 'game-1', title: 'Mine', ownerId: 'user-1' }] };
    renderMenu('/games');
    expect(screen.queryByText('1', { selector: '.studio-menu-badge' })).toBeNull();
    expect(screen.queryByText(job.plan.title)).toBeNull();
  });
  it('closes an open foreign review when the same administrator is demoted', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'admin', capability: 'creator' } };
    state.adminReviewGames = { games: [{ id: 'foreign', ownerId: 'other', title: 'Other', slug: 'other' }] };
    state.workerReviews = [
      {
        kind: 'round',
        gameId: 'foreign',
        round: { id: 'r', ticket: '3', question: 'Private review', media: [{ kind: 'still', url: '/review.png' }] },
      },
    ];
    const view = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/games']}>
          <TestStudioMenu />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
    fireEvent.click(screen.getByRole('button', { name: /Private review/ }));
    expect(screen.getByRole('dialog', { name: 'Needs Review' })).toBeVisible();
    state.admin = { data: { platformRole: 'none', capability: 'creator' } };
    state.adminReviewGames = null;
    state.workerReviews = [];
    view.rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/games']}>
          <TestStudioMenu />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('dialog', { name: 'Needs Review' })).toBeNull();
    expect(screen.queryByText('Private review')).toBeNull();
  });
  it('removes cached decisions and builds after the same user becomes a player', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'none', capability: 'creator' } };
    state.decisions = [decision('d1')];
    const job = {
      ...buildChatJob({ creatorId: 'user-1', state: 'done' }),
      state: 'done' as const,
      stage: 'done' as const,
    };
    state.jobs = { jobs: [job], active: [], games: [{ id: 'game-1', title: 'Mine', ownerId: 'user-1' }] };
    const view = renderMenu('/games');
    expect(screen.getByText('1', { selector: '.studio-menu-badge' })).toBeVisible();
    state.admin = { data: { platformRole: 'none', capability: 'player' } };
    view.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(screen.queryByText('1', { selector: '.studio-menu-badge' })).toBeNull();
    expect(screen.queryByText(job.plan.title)).toBeNull();
  });
  it('acknowledges only the current game’s updates from Activity', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'none', capability: 'creator' } };
    setUpdateOwner('user-1');
    renderMenu('/g/game-blobs');
    act(() => {
      pushUpdate('Blobs update', 'game-blobs');
      pushUpdate('Other update', 'game-other');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(scopedUpdates(notifyState(), 'user-1', 'game-blobs').unread).toBe(0);
    expect(scopedUpdates(notifyState(), 'user-1', 'game-other').unread).toBe(1);
  });

  it('hides a cached build update when an open Builds sheet is demoted to player', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'none', capability: 'creator' } };
    setUpdateOwner('user-1');
    const view = renderMenu('/g/game-blobs');
    act(() => pushUpdate('Private build update', 'game-blobs'));
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getByText('Private build update')).toBeVisible();
    state.admin = { data: { platformRole: 'none', capability: 'player' } };
    view.rerender(
      <MemoryRouter initialEntries={['/g/game-blobs']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(screen.queryByText('Private build update')).toBeNull();
    setUpdateOwner(undefined);
  });
  it('requests build data only for the signed-in creator’s games', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.jobs.games = [
      { id: 'mine', title: 'Mine', ownerId: 'user-1' },
      { id: 'other', title: 'Other', ownerId: 'user-2' },
    ];
    renderMenu('/games');
    expect(workerHooks.observed).toHaveBeenLastCalledWith([{ id: 'mine', title: 'Mine', ownerId: 'user-1' }]);
  });

  it('keeps sound beside the new game without a decision badge', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1'), decision('d2')];
    renderMenu('/new');
    const volume = screen.getByRole('button', { name: 'Mute' });
    expect(volume.querySelector('.studio-menu-badge')).toBeNull();
    fireEvent.click(volume);
    expect(sound.setMuted).toHaveBeenCalledWith(true);
  });

  it.each(['/all', '/all/', '/new', '/new/'])('offers the menu on %s', (path) => {
    renderMenu(path);
    const trigger = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trigger).toHaveFocus();
  });

  it('shows live worker progress in the builds control', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.workers = [{ ticket: '12', title: 'Forest backdrop', percent: 50, etaSeconds: 10 }];
    renderMenu('/games');
    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(menu).toHaveAccessibleDescription(/50% build progress/);
    expect(ringOf(menu)).toBe('50 100');
    fireEvent.click(menu);
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getByText('Forest backdrop')).toBeVisible();
    expect(screen.getByText('50%')).toBeVisible();
    expect(screen.queryByText(/left/)).toBeNull();
  });

  it('opens activity from the library banner while agents are running', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.workers = [{ ticket: '12', title: 'Forest backdrop', percent: 50, etaSeconds: 10, running: true }];
    renderMenu('/all');
    fireEvent.click(screen.getByRole('button', { name: /1 agent working/ }));
    expect(screen.getByRole('region', { name: 'Activity' })).toBeVisible();
  });

  it('does not describe build progress while a creator is playing', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.workers = [{ ticket: '12', title: 'Forest backdrop', percent: 50, etaSeconds: 10 }];
    renderMenu('/g/game-1');
    expect(screen.getByRole('button', { name: 'Menu' })).not.toHaveAccessibleDescription(/build progress/);
  });
  it('draws the same menu button for every game, whatever look its controls ask for', () => {
    const view = render(
      <MemoryRouter>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>,
    );
    const button = screen.getByRole('button', { name: 'Menu' });
    const shared = button.innerHTML;
    view.rerender(
      <MemoryRouter>
        <GameMenuProvider>
          <StudioMenu />
          <ThemedControls />
        </GameMenuProvider>
      </MemoryRouter>,
    );
    expect(button.getAttribute('style')).toBeNull();
    expect(button.innerHTML).toBe(shared);
  });
  it('keeps the global menu available on a game menu screen', () => {
    const view = render(
      <MemoryRouter>
        <GameMenuProvider>
          <StudioMenu />
          <GameMenuScreen hideButton />
        </GameMenuProvider>
      </MemoryRouter>,
    );
    const trigger = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(trigger).toHaveFocus();
    view.unmount();
  });

  it('reports the global play menu opening and closing to the game', async () => {
    render(
      <MemoryRouter initialEntries={['/g/game-1']}>
        <GameMenuProvider>
          <StudioMenu />
          <GameMenuScreen hideButton={false} />
          <GlobalMenuState />
        </GameMenuProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await waitFor(() => expect(screen.getByTestId('global-menu-state')).toHaveTextContent('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    await waitFor(() => expect(screen.getByTestId('global-menu-state')).toHaveTextContent('false'));
  });

  it('uses the game bug composer and sends its log from the player menu', async () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'none', capability: 'player' }, attested: true };
    const file = vi.fn().mockResolvedValue({});
    function GameControls() {
      const controls = useMemo(
        () => ({ actions: [], extras: [], bug: { file, readLog: () => 'frame log', captureStills: async () => [] } }),
        [],
      );
      useGameMenuControls(controls);
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/g/game-1']}>
        <GameMenuProvider>
          <StudioMenu />
          <GameControls />
        </GameMenuProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    expect(screen.getByText(/game\.log/)).toBeVisible();
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'The gate froze' },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(file).toHaveBeenCalledWith('The gate froze', 'frame log', expect.any(String), []));
  });

  it('opens a sheet on the title with a report entry and no signed-in links', () => {
    renderMenu('/');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Report a bug' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Credits' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Versions' })).not.toBeInTheDocument();
  });

  // Kevin (2026-11-08): the menu expands a row of circles beside the button, not a dropdown panel; details open only
  // for the circle tapped, and the menu button or a tap outside folds the row away.
  it('expands circles nearest-first with no panel, and folds on the menu button or a tap outside', () => {
    // Its own id: the start announcement is remembered per job across tests.
    const job = runningJob({ id: 'job-row' });
    state.session = { data: { user: { id: 'user-1' } } };
    state.jobs = { jobs: [job], active: [job], games: [{ id: 'game-1', title: 'Moon Vault' }] };
    renderMenu('/games');
    const trigger = screen.getByRole('button', { name: 'Menu' });

    fireEvent.click(trigger);
    expect(screen.getByRole('region', { name: 'Tasks' })).toBeVisible();

    fireEvent.click(trigger);
    expect(screen.queryByRole('group', { name: 'Menu' })).not.toBeInTheDocument();

    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
  });

  it('mutes on a tap, sets the level by dragging or arrow keys, and opens the slider on a long press', () => {
    vi.useFakeTimers();
    renderMenu('/new');
    const volume = screen.getByRole('button', { name: 'Mute' });

    fireEvent.click(volume);
    expect(sound.setMuted).toHaveBeenCalledWith(true);

    sound.setMuted.mockReset();
    fireEvent.pointerDown(volume, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(volume, { clientX: 100, clientY: 76, buttons: 1 });
    fireEvent.pointerUp(volume);
    fireEvent.click(volume);
    expect(sound.setVolume).toHaveBeenLastCalledWith(0.95);
    expect(ringOf(volume)).toBe('95 100');
    expect(sound.setMuted).not.toHaveBeenCalled();

    fireEvent.keyDown(volume, { key: 'ArrowDown' });
    expect(sound.setVolume).toHaveBeenLastCalledWith(0.9);

    fireEvent.pointerDown(volume, { clientX: 100, clientY: 100 });
    act(() => vi.advanceTimersByTime(450));
    fireEvent.pointerUp(volume);
    fireEvent.click(volume);
    expect(screen.getByRole('slider', { name: 'Volume' })).toHaveValue('0.9');
    expect(sound.setMuted).not.toHaveBeenCalled();
    // Core #2423: the volume circle is a GlassOrb and its slider the library slider.
    expect(volume).toHaveClass('ogm-glass-orb', 'menu-circle');
    expect(screen.getByRole('slider', { name: 'Volume' })).toHaveClass('ogm-glass-slider');
  });

  // A press that never becomes a click (a right-click, a cancelled touch) must not leave the level following the
  // mouse: only a held primary press drags.
  it('changes the level only while the primary button is held', () => {
    renderMenu('/new');
    const volume = screen.getByRole('button', { name: 'Mute' });

    fireEvent.pointerDown(volume, { clientX: 100, clientY: 100, button: 2 });
    fireEvent.pointerMove(volume, { clientX: 100, clientY: 40, buttons: 2 });
    fireEvent.pointerUp(volume, { button: 2 });
    fireEvent.pointerMove(volume, { clientX: 100, clientY: 20 });

    fireEvent.pointerDown(volume, { clientX: 100, clientY: 100 });
    fireEvent.pointerUp(volume);
    fireEvent.pointerMove(volume, { clientX: 100, clientY: 40 });

    expect(sound.setVolume).not.toHaveBeenCalled();
  });

  it('shows signed-in and game actions only in their relevant context', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'maintainer', capability: 'creator' } };
    state.jobs.games = [{ id: 'game-1', title: 'Game', ownerId: 'user-1' }];

    const view = renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    openMore();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveClass('ogm-glass-row', 'ogm-studio-menu-item');
    expect(screen.getByRole('link', { name: 'Catalogue' })).toHaveAttribute('href', '/all/catalogue');
    // Credits belong to each game (its pause menu), not to the studio.
    expect(screen.queryByRole('link', { name: 'Credits' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toHaveClass('ogm-studio-menu-item', 'ogm-menu-danger');
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin');
    expect(screen.queryByRole('link', { name: 'Versions' })).not.toBeInTheDocument();

    view.unmount();
    renderMenu('/g/game-1?mode=edit');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    // In the editor the game's versions open in place (#2155), with publishing and branches one tap on.
    fireEvent.click(screen.getByRole('button', { name: /^Versions/ }));

    fireEvent.click(screen.getByRole('button', { name: /^Other versions/ }));
    expect(screen.getByRole('link', { name: /^Manage versions/ })).toHaveAttribute('href', '/g/game-1/versions');
  });

  it('puts play actions in the icon row and returns focus to the glass menu button after selection', async () => {
    const onEdit = vi.fn();
    render(
      <MemoryRouter initialEntries={['/g/game-1']}>
        <GameMenuProvider>
          <StudioMenu />
          <TestPlayControls onEdit={onEdit} />
        </GameMenuProvider>
      </MemoryRouter>,
    );
    const trigger = screen.getByRole('button', { name: 'Menu' });
    await waitFor(() => expect(trigger).toHaveAttribute('data-game-play', 'true'));

    fireEvent.click(trigger);

    openMore();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    expect(onEdit).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('keeps the game iframe focused when an editor menu action starts arena play', async () => {
    state.session = { data: { user: { id: 'user-1' } } };
    function ArenaControls() {
      const controls = useMemo(
        () => ({
          actions: [
            {
              id: 'play',
              label: 'Play',
              icon: 'play',
              onSelect: () => screen.getByTitle('Game frame').focus(),
            },
          ],
          extras: [],
          editorGameId: 'game-1',
        }),
        [],
      );
      useGameMenuControls(controls);
      return <iframe title="Game frame" />;
    }
    render(
      <MemoryRouter initialEntries={['/g/game-1?mode=edit']}>
        <QueryClientProvider client={queryClient}>
          <GameMenuProvider>
            <StudioMenu />
            <ArenaControls />
          </GameMenuProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    const trigger = screen.getByRole('button', { name: 'Menu' });
    await waitFor(() => expect(trigger).toHaveAttribute('data-game-play', 'true'));
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
    expect(screen.getByTitle('Game frame')).toHaveFocus();
  });

  it('opens and closes the editor menu when the game requests a pause', async () => {
    state.session = { data: { user: { id: 'user-1' } } };
    function GamePauseRequest() {
      const { setOpen } = useGameMenu();
      const controls = useMemo(() => ({ actions: [], extras: [], editorGameId: 'game-1' }), []);
      useGameMenuControls(controls);
      return <button onClick={() => setOpen(true)}>Request pause</button>;
    }
    render(
      <MemoryRouter initialEntries={['/g/game-1?mode=edit']}>
        <QueryClientProvider client={queryClient}>
          <GameMenuProvider>
            <StudioMenu />
            <GamePauseRequest />
          </GameMenuProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Request pause' }));
    expect(await screen.findByRole('dialog', { name: 'Menu' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument());
  });

  it('keeps the game iframe focused when a pause action closes its panel', () => {
    function PausePanel() {
      const { setPausePanelVisible } = useGameMenu();
      return (
        <>
          <iframe title="Game frame" />
          <button onClick={() => setPausePanelVisible(true)}>Open pause</button>
          <button
            onClick={() => {
              setPausePanelVisible(false);
              screen.getByTitle('Game frame').focus();
            }}
          >
            Play
          </button>
        </>
      );
    }
    render(
      <MemoryRouter initialEntries={['/g/game-1?mode=edit']}>
        <GameMenuProvider>
          <StudioMenu />
          <PausePanel />
        </GameMenuProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open pause' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(screen.getByTitle('Game frame')).toHaveFocus();
  });

  it('keeps an in-flight game extra mounted while the menu is folded', async () => {
    render(
      <MemoryRouter initialEntries={['/g/game-1']}>
        <GameMenuProvider>
          <StudioMenu />
          <TestPendingControls />
        </GameMenuProvider>
      </MemoryRouter>,
    );
    const trigger = screen.getByRole('button', { name: 'Menu' });
    await waitFor(() => expect(trigger).toHaveAttribute('data-game-play', 'true'));

    fireEvent.click(trigger);
    openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
    expect(screen.getByRole('button', { name: 'Invite pending' })).toBeDisabled();

    fireEvent.click(trigger);
    expect(screen.queryByRole('button', { name: 'Invite pending' })).not.toBeInTheDocument();
    fireEvent.click(trigger);
    openMore();

    expect(screen.getByRole('button', { name: 'Invite pending' })).toBeDisabled();
  });

  it('keeps registered interaction boundaries inside the open menu', () => {
    render(
      <MemoryRouter>
        <GameMenuProvider>
          <StudioMenu />
          <button type="button" data-studio-menu-boundary>
            Pause action
          </button>
        </GameMenuProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Pause action' }));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
  });

  it('leaves the invoking menu open when an editor picker handles Escape from outside both panels', () => {
    render(
      <MemoryRouter>
        <GameMenuProvider>
          <StudioMenu />
          <div data-studio-menu-boundary="editor-asset-picker" />
        </GameMenuProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  });

  function openEditorPickerFromMenu() {
    state.session = { data: { user: { id: 'user-1' } } };
    state.jobs.games = [{ id: 'game-1', title: 'Game', ownerId: 'user-1' }];
    const manifest = {
      palette: { categories: [], items: [] },
      tools: [],
      controls: [
        {
          id: 'scene.music',
          label: 'Music',
          scope: 'global',
          path: '/globals/scene.music',
          widget: { kind: 'asset', assetKind: 'music' },
          default: { id: 't3:game/default' },
        },
      ],
    } as unknown as GameManifest;
    const session = {
      doc: { schemaVersion: 1, globals: {}, entities: {} },
      selection: [],
      readOnly: false,
      saved: 'saved',
      tool: 'select',
    } as unknown as EditorSessionState;
    const onCommand = vi.fn();
    render(
      <MemoryRouter initialEntries={['/g/game-1?mode=edit']}>
        <TestStudioMenu />
        <button type="button">Outside control</button>
        <QueryClientProvider client={queryClient}>
          <EditorChrome
            gameId="game-1"
            manifest={manifest}
            session={session}
            onCommand={onCommand}
            onUndo={vi.fn()}
            onRedo={vi.fn()}
            onTool={vi.fn()}
            onDelete={vi.fn()}
            onDuplicate={vi.fn()}
            onInstanceCount={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    const menu = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(menu);
    openMore();
    const slot = screen.getByRole('button', { name: 'Music' });
    fireEvent.click(slot);
    const pickerBack = screen.getByRole('button', { name: 'Back to the editor' });
    expect(pickerBack).toHaveFocus();
    return { menu, slot, pickerBack, onCommand };
  }

  it.each(['outside control', 'menu shade'])('dismisses the picker with its inspector on %s press', async (target) => {
    const { menu, slot, pickerBack, onCommand } = openEditorPickerFromMenu();
    const restoreSlot = vi.spyOn(slot, 'focus');

    const outside =
      target === 'menu shade'
        ? slot.closest('.game-menu-shade')!
        : screen.getByRole('button', { name: 'Outside control' });
    fireEvent.pointerDown(outside);

    await waitFor(() => expect(pickerBack).not.toBeInTheDocument());
    expect(slot).not.toBeVisible();
    expect(restoreSlot).not.toHaveBeenCalled();
    expect(menu).toHaveFocus();
    expect(onCommand).not.toHaveBeenCalled();

    fireEvent.click(menu);
    openMore();
    expect(slot).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Back to the editor' })).not.toBeInTheDocument();
  });

  it('keeps picker and inline catalogue focus inside the invoking Studio dialog', () => {
    queryClient.setQueryData(['editor-picker-allowlist', 'game-1', 'user-1'], { assets: [] });
    try {
      const { slot, pickerBack, onCommand } = openEditorPickerFromMenu();
      const dialog = screen.getByRole('dialog', { name: 'Menu' });
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog).toContainElement(pickerBack);
      const picker = within(dialog).getByRole('group', { name: 'Music' });
      const undo = within(picker).getByRole('button', { name: 'Undo' });
      const visible = { length: 1 } as DOMRectList;
      vi.spyOn(pickerBack, 'getClientRects').mockReturnValue(visible);
      vi.spyOn(undo, 'getClientRects').mockReturnValue(visible);
      expect(fireEvent.keyDown(pickerBack, { key: 'Tab', shiftKey: true })).toBe(false);
      expect(undo).toHaveFocus();
      expect(fireEvent.keyDown(undo, { key: 'Tab' })).toBe(false);
      expect(pickerBack).toHaveFocus();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Add from the catalogue' }));
      const browserBack = within(dialog).getByRole('button', { name: 'Back to the editor' });
      fireEvent.pointerDown(browserBack);
      fireEvent.click(browserBack);

      const returnedBack = within(dialog).getByRole('button', { name: 'Back to the editor' });
      expect(returnedBack).toHaveFocus();
      fireEvent.click(returnedBack);
      expect(slot).toHaveFocus();
      expect(onCommand).not.toHaveBeenCalled();
    } finally {
      queryClient.removeQueries({ queryKey: ['editor-picker-allowlist', 'game-1', 'user-1'] });
    }
  });

  it.each([
    // A UI library sheet (GlassDialog) opened from a review card in the menu.
    'ogm-glass-scrim',
    'review-deck-reason-backdrop',
    'review-deck-fullscreen-backdrop',
    // The rollback confirmation: closing the menu on press would unmount it before the click lands.
    'versioning-dialog-backdrop',
  ])('keeps the menu open while interacting with %s', (backdrop) => {
    render(
      <MemoryRouter>
        <GameMenuProvider>
          <StudioMenu />
          <div className={backdrop}>
            <button type="button">Send review note</button>
          </div>
        </GameMenuProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Send review note' }));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  });

  it('leaves the resource ring unknown when only build budget windows are available', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.energy = {
      data: {
        level: 'limited',
        preference: 'balanced',
        windows: [
          { window: 'day', usedPercent: 40, resetsAt: '2026-11-09T08:00:00.000Z' },
          { window: 'week', usedPercent: 80, resetsAt: '2026-11-09T08:00:00.000Z' },
          { window: 'month', usedPercent: null, resetsAt: '2026-12-01T08:00:00.000Z' },
        ],
        services: [
          { service: 'voice', usedPercent: null },
          { service: 'images', usedPercent: null },
        ],
        // No sources: the API before #1217 sent none.
      } as EnergyView,
    };

    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('button', { name: 'Minerals unknown, Gas unknown' })).toBeVisible();
  });

  it('focuses Resources when browser Forward reopens it from the game select menu', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    let navigateHistory: ReturnType<typeof useNavigate>;
    function ResourceLocation() {
      navigateHistory = useNavigate();
      const { pathname, search, state } = useLocation();
      if (pathname !== '/settings/energy') return null;
      return (
        <SettingsPage title="Resources" back={-1} controllerNavigation>
          <output aria-label="Location">{`${pathname}${search}:${state?.resourcesFrom ?? ''}`}</output>
        </SettingsPage>
      );
    }
    render(
      <MemoryRouter initialEntries={['/all?spotlight=game-1']}>
        <div className="app-chrome">
          <TestStudioMenu />
          <ResourceLocation />
        </div>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Minerals unknown, Gas unknown' }));
    expect(screen.getByLabelText('Location')).toHaveTextContent('/settings/energy?from=games:/all?spotlight=game-1');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    const opener = screen.getByRole('button', { name: 'Menu' });
    expect(opener).toHaveFocus();
    fireEvent.click(opener);
    act(() => void navigateHistory(1));

    expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
  });

  it('recovers controller focus inside the open Resources menu', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    render(
      <MemoryRouter initialEntries={['/settings/energy']}>
        <div className="app-chrome">
          <TestStudioMenu />
          <SettingsPage title="Resources" back="/settings" controllerNavigation>
            {null}
          </SettingsPage>
        </div>
      </MemoryRouter>,
    );

    const back = screen.getByRole('button', { name: 'Back' });
    const menu = screen.getByRole('button', { name: 'Menu' });
    fireEvent.keyDown(back, { key: 'ArrowRight' });
    expect(menu).toHaveFocus();
    fireEvent.click(menu);

    const panel = within(screen.getByRole('dialog', { name: 'Menu' }));
    const close = panel.getByRole('button', { name: 'Close menu' });
    expect(close).toHaveFocus();
    close.blur();
    expect(document.body).toHaveFocus();
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'ArrowDown' });
    const tasks = panel.getByRole('button', { name: 'Tasks, 0 open' });
    expect(tasks).toHaveFocus();
    fireEvent.keyDown(tasks, { key: 'Escape' });
    expect(menu).toHaveFocus();
  });

  it('uses the studio menu on an encoded editor Resources route', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'none', capability: 'creator' }, attested: true };
    state.jobs.games = [{ id: 'game-1', title: 'Forest Road', ownerId: 'user-1' }];
    renderMenu('/g/game-1/%72esources?mode=edit');

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const menu = within(screen.getByRole('dialog', { name: 'Menu' }));
    expect(menu.getByRole('heading', { name: 'Menu' })).toBeVisible();
    expect(menu.queryByRole('button', { name: /^Versions/ })).not.toBeInTheDocument();
  });

  it('rings a provider reading when it is tighter than every window, and ignores an unknown one', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    const source = (id: string, usedPercent: number | null) => ({
      id,
      label: id,
      usedPercent,
      resetsAt: null,
      basis: usedPercent === null ? ('unknown' as const) : ('reported' as const),
      observedAt: null,
      stale: false,
    });
    state.energy = {
      data: {
        level: 'limited',
        preference: 'balanced',
        windows: [
          { window: 'day', usedPercent: 40, resetsAt: '2026-11-09T08:00:00.000Z' },
          { window: 'week', usedPercent: null, resetsAt: '2026-11-09T08:00:00.000Z' },
          { window: 'month', usedPercent: null, resetsAt: '2026-12-01T08:00:00.000Z' },
        ],
        services: [
          { service: 'voice', usedPercent: null },
          { service: 'images', usedPercent: null },
        ],
        sources: [
          { ...source('codex:primary', null), label: 'Codex' },
          { ...source('claude:week', 90), label: 'Claude' },
        ],
      },
    };

    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('button', { name: 'Minerals 10 percent remaining, Gas unknown' })).toBeVisible();
  });

  it('moves build progress to the menu and announces each start and end once', () => {
    const job = runningJob();
    state.session = { data: { user: { id: 'user-1' } } };
    state.jobs = { jobs: [job], active: [job], games: [{ id: 'game-1', title: 'Moon Vault' }] };

    const view = renderMenu('/games');
    const trigger = screen.getByRole('button', { name: 'Menu' });
    expect(trigger).toHaveAttribute('data-building', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Building Moon Vault');

    expect(trigger).toHaveAccessibleDescription(/42% build progress/);
    expect(ringOf(trigger)).toBe('42 100');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getByRole('button', { name: /Build the moon gate.*Active.*Building rooms.*42%/ })).toBeVisible();

    view.unmount();
    const remounted = renderMenu('/games');
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    const finished = runningJob({
      state: 'done',
      stage: 'done',
      stageText: 'Ready to try',
      progressPercent: 100,
      terminalAt: new Date().toISOString(),
    });
    state.jobs = { jobs: [finished], active: [], games: [{ id: 'game-1', title: 'Moon Vault' }] };
    remounted.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );

    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('data-building', 'false');
    expect(screen.getByRole('status')).toHaveTextContent('Finished building Moon Vault');
  });

  it('removes a just-finished build when its recent window expires', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-03T18:00:00.000Z'));
    const finished = runningJob({
      state: 'done',
      stage: 'done',
      stageText: 'Ready to try',
      progressPercent: 100,
      terminalAt: new Date().toISOString(),
    });
    state.session = { data: { user: { id: 'user-1' } } };
    state.jobs = { jobs: [finished], active: [], games: [{ id: 'game-1', title: 'Moon Vault' }] };
    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getByRole('button', { name: /Build the moon gate.*Finished.*Ready to try.*100%/ })).toBeVisible();

    act(() => vi.advanceTimersByTime(5 * 60 * 1000 + 1));

    expect(screen.queryByRole('group', { name: /Moon Vault builds/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Activity' })).toBeVisible();
  });

  // Kevin (2026-11-08): the top-right button says how many decisions are open, across every game, including a
  // registered game's Commands that no build job owns; a build's request count alone showed Blobs as 0.
  it('badges every open decision across games, red only when one blocks its build', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1'), decision('d2', { game_id: 'game-castle', game_title: 'Castle' })];

    const view = renderMenu('/games');
    const trigger = screen.getByRole('button', { name: 'Menu' });

    expect(screen.getByText('2', { selector: '.studio-menu-badge' })).toBeVisible();
    expect(trigger).toHaveAttribute('data-blocking', 'false');
    expect(trigger).toHaveAttribute('aria-describedby', 'studio-menu-requests');
    expect(document.getElementById('studio-menu-requests')).toHaveTextContent('2 tasks open');

    view.unmount();
    state.decisions = [decision('d1'), decision('d3', { blocking: true })];
    renderMenu('/games');
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('data-blocking', 'true');
  });

  // #854 Ask and Notify: the instance owner reaches the Executor from the menu; a reply only raises the count (#878).
  it('offers the owner the Executor thread and counts unread replies on the badge, not as text', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.threadAccess = true;
    state.unreadReplies = 2;
    state.decisions = [decision('d1')];
    renderMenu('/games');

    expect(screen.getByText('1', { selector: '.studio-menu-badge' })).toBeVisible();
    expect(document.getElementById('studio-menu-requests')).toHaveTextContent('1 task open');
    expect(document.querySelector('.worker-tracker-toast')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(thread.openThread).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
  });

  // #2197: Reviews is Tasks, and the owner's Executor chat sits folded under the list; the bar opens the thread
  // over the list without closing the menu, so closing the chat returns to the tasks.
  it('folds the owner’s Executor chat under Tasks and opens the thread from it', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.threadAccess = true;
    state.newestThreadText = 'Moved the boss to the front';
    state.decisions = [decision('d1')];
    renderMenu('/games');

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tasks, 1 open' }));
    const list = screen.getByRole('dialog', { name: 'Tasks' });
    const bar = within(list).getByRole('button', { name: 'Open the Executor chat' });
    expect(bar).toHaveTextContent('Moved the boss to the front');
    fireEvent.click(bar);
    expect(thread.openThread).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'Tasks' })).toBeVisible();
  });

  // #2275: a review card links straight to the Tasks list, or to one card in it.
  it('opens the Tasks list from a link', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1')];
    renderMenu('/all?menu=reviews');

    expect(screen.getByRole('dialog', { name: 'Tasks' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back to menu' }));
    expect(screen.queryByRole('dialog', { name: 'Tasks' })).not.toBeInTheDocument();
  });

  it('opens the Tasks list from a link followed while the menu is open', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1')];
    let go: ((path: string) => void) | undefined;
    function Navigator() {
      const navigate = useNavigate();
      go = (path) => void navigate(path);
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/all']}>
        <Navigator />
        <TestStudioMenu />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.queryByRole('dialog', { name: 'Tasks' })).not.toBeInTheDocument();
    act(() => go?.('/all?menu=reviews'));
    expect(screen.getByRole('dialog', { name: 'Tasks' })).toBeVisible();
  });

  it('opens one review card from a link', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.admin = { data: { platformRole: 'admin', capability: 'creator' } };
    state.adminReviewGames = { games: [{ id: 'foreign', ownerId: 'other', title: 'Other', slug: 'other' }] };
    state.workerReviews = [
      {
        kind: 'round',
        gameId: 'foreign',
        round: { id: 'r', ticket: '3', question: 'Linked review', media: [{ kind: 'still', url: '/review.png' }] },
      },
    ];
    renderMenu('/all?menu=reviews&review=r');

    expect(screen.getByRole('dialog', { name: 'Tasks' })).toBeVisible();
    expect(screen.getByRole('dialog', { name: 'Needs Review' })).toBeVisible();
  });

  it('shows Tasks without the Executor bar to a creator who is not the instance owner', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.newestThreadText = 'Moved the boss to the front';
    state.decisions = [decision('d1')];
    renderMenu('/games');

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tasks, 1 open' }));
    const list = screen.getByRole('dialog', { name: 'Tasks' });
    expect(within(list).queryByRole('button', { name: 'Open the Executor chat' })).toBeNull();
  });

  // #854 Status: "is everything in prod?" answered per game at a glance, quiet games included.
  it('shows every owned game with whether it is live, what waits on the creator and what is building', () => {
    const job = runningJob({ id: 'job-status', gameId: 'game-blobs', plan: { title: 'Big Endless button' } });
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1', { summary: 'Which menu?' })];
    state.jobs = {
      jobs: [job],
      active: [job],
      games: [
        { id: 'game-blobs', title: 'Blobs', ownerId: 'user-1', live: true },
        { id: 'game-cellar', title: 'Goblin Cellar', ownerId: 'user-1', live: false },
        { id: 'game-other', title: 'Not mine', ownerId: 'user-2', live: true },
      ],
    };
    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));

    const blobs = screen.getByRole('group', { name: 'Blobs builds' });
    expect(within(blobs).getByRole('link', { name: 'Live' })).toHaveAttribute('href', '/g/game-blobs');
    expect(blobs).toHaveTextContent('Which menu?Waiting on you');
    expect(blobs).toHaveTextContent('Big Endless button');
    const cellar = screen.getByRole('group', { name: 'Goblin Cellar builds' });
    expect(within(cellar).queryByRole('link', { name: 'Live' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Not mine builds' })).toBeNull();

    fireEvent.click(within(blobs).getByRole('button', { name: /^Which menu\?/u }));
    expect(screen.getByRole('dialog', { name: 'Which menu?' })).toBeVisible();
  });

  it('offers no Executor thread to a creator the API refuses', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.queryByRole('button', { name: /^Ask/u })).not.toBeInTheDocument();
  });

  it('shows no badge to a visitor who is not signed in', () => {
    state.decisions = [decision('d1')];
    renderMenu('/');
    expect(document.querySelector('.studio-menu-badge')).toBeNull();
  });

  it('lists the decision questions in the order given, and opens the one chosen in the deck', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1', { blocking: true }), decision('d2', { summary: undefined, title: 'Gate' })];
    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: /Tasks, 2 open/ }));

    const list = screen.getByRole('dialog', { name: 'Tasks' });
    expect(within(list).getByRole('button', { name: /^Which d1/ })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: /^Which d2/ }));

    expect(screen.getByRole('dialog', { name: 'Gate' })).toBeVisible();
    expect(within(screen.getByRole('dialog', { name: 'Gate' })).getByText('Which d2?')).toBeVisible();
    expect(list).toBeVisible();
  });

  it('counts a round and its linked command as one review', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.workerReviews = [
      { kind: 'round', gameId: 'game-blobs', round: { id: 'r', ticket: '3', question: 'Which d1?', media: [] } },
    ];
    state.decisions = [decision('d1', { ticket: '3', review_round_id: 'r' })];
    renderMenu('/games');
    expect(screen.getByRole('button', { name: 'Menu' }).querySelector('.studio-menu-badge')).toHaveTextContent('1');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('button', { name: 'Tasks, 1 open' })).toBeVisible();
  });

  // Kevin answered the same round twice when a worker Command repeated it (#2153).
  it('counts a ticket round once when its Command is posted twice, and a new round replaces the old', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.workerReviews = [
      {
        kind: 'round',
        gameId: 'game-blobs',
        round: { id: 'r1', ticket: '3', question: 'Old?', media: [], superseded: true, postedAt: '2026-12-07T09:00Z' },
      },
      {
        kind: 'round',
        gameId: 'game-blobs',
        round: { id: 'r2', ticket: '3', question: 'Which look?', media: [], postedAt: '2026-12-07T10:00Z' },
      },
    ];
    state.decisions = [
      decision('d1', { ticket: '3', review_round_id: 'r1' }),
      decision('d2', { ticket: '3', opened_at: '2026-12-07T10:01Z' }),
      decision('d3', { ticket: '3', opened_at: '2026-12-07T10:02Z', question: 'Which d2?' }),
    ];
    renderMenu('/games');
    expect(screen.getByRole('button', { name: 'Menu' }).querySelector('.studio-menu-badge')).toHaveTextContent('2');
  });

  // Kevin (#612): queued words-only questions are one entry, set apart from the decisions, and open only when tapped.
  it('offers a game’s quick voice chat as one counted entry beside the decisions, opened only on a tap', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1')];
    state.sessions = [{ game_id: 'game-castle', game_title: 'Castle', count: 6 }];
    renderMenu('/games');

    expect(screen.getByText('2', { selector: '.studio-menu-badge' })).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: /Tasks, 2 open/ }));
    const entry = screen.getByRole('button', { name: /Quick voice chat.*6 questions/ });

    fireEvent.click(entry);

    expect(screen.getByRole('dialog', { name: 'Voice chat Castle' })).toHaveTextContent('user-1 6');
    expect(screen.getByRole('dialog', { name: 'Tasks' })).toBeVisible();
  });

  it('does not announce existing reviews when the initial command feed loads', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.reviewLoading = true;
    const view = renderMenu('/games');
    state.decisions = [decision('d1')];
    state.reviewLoading = false;
    view.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: 'New review ready' })).not.toBeInTheDocument();
    state.decisions = [decision('d1'), decision('d2')];
    view.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: 'New review ready' })).not.toBeInTheDocument();
  });

  it('counts a voice session once instead of counting its queued questions again', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [
      decision('queued', { text_only: true }),
      decision('report:123', { text_only: true }),
      decision('review'),
    ];
    state.sessions = [{ game_id: 'game-blobs', game_title: 'Blobs', count: 5 }];
    renderMenu('/games');
    expect(screen.getByRole('button', { name: 'Menu' }).querySelector('.studio-menu-badge')).toHaveTextContent('3');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tasks, 3 open' }));
    expect(screen.getByRole('button', { name: /Quick voice chat.*5 questions/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /^Which review/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /^Which report:123/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Which queued/ })).toBeNull();
  });

  it('counts a game ticket newly waiting for review without overlay text', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.workers = [{ ticket: 'game:42', title: 'New build', percent: 50, etaSeconds: null, state: 'in-progress' }];
    const view = renderMenu('/games');
    state.workers = [{ ticket: 'game:42', title: 'New build', percent: null, etaSeconds: null, state: 'human-review' }];
    view.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(screen.queryByText('New build')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Menu' }).querySelector('.studio-menu-badge')).toHaveTextContent('1');
    expect(screen.queryByRole('button', { name: 'New review ready' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.queryByRole('button', { name: 'New review ready' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  });

  it('keeps the popover open when reviews finish loading after a hammer tap', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.jobsLoading = true;
    setUpdateOwner('user-1');
    pushUpdate('Build update');
    const view = renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    state.jobsLoading = false;
    state.jobs.games = [{ id: 'game', title: 'Game', ownerId: 'user-1' }];
    state.workerReviewsLoading = true;
    view.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('dialog', { name: 'Needs Review' })).toBeNull();
    state.workerReviewsLoading = false;
    state.workerReviews = [
      { kind: 'round', gameId: 'game', round: { id: 'r', ticket: '3', question: null, media: [] } },
    ];
    view.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('dialog', { name: 'Needs Review' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Review this round, Review, ticket 3' }));
    expect(screen.getByRole('dialog', { name: 'Needs Review' })).toBeVisible();
  });

  it('closes a Builds review when the signed-in creator changes', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1')];
    const view = renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Which d1/ }));
    expect(screen.getByRole('dialog', { name: /Topic d1/ })).toBeVisible();
    state.session = { data: { user: { id: 'user-2' } } };
    state.decisions = [decision('d2')];
    view.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('dialog', { name: /Topic d1/ })).not.toBeInTheDocument();
  });

  it.each(['/g/game-blobs'])('keeps updates in Activity in %s', (path) => {
    state.session = { data: { user: { id: 'user-1' } } };
    setUpdateOwner('user-1');
    const view = renderMenu(path);
    act(() => pushUpdate('Private build update', 'game-blobs'));
    expect(screen.queryByText('Private build update')).not.toBeInTheDocument();
    // Play mode carries no tickets or agent context (#1326), so the button over the game shows no count.
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getByText('Private build update')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close activity' }));
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getByText('Private build update')).toBeVisible();
    view.unmount();
    setUpdateOwner(undefined);
  });

  it('continues only through the current game’s decisions from Reviews', async () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1'), decision('other', { game_id: 'game-castle' }), decision('d2')];
    renderMenu('/g/game-blobs');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: /Tasks, 2 open/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Which d1/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: /Topic d1/ })).getByRole('button', { name: 'A' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next decision' }));
    expect(screen.getByRole('dialog', { name: /Topic d2/ })).toBeVisible();
    expect(screen.queryByText('Which other?')).toBeNull();
  });

  it('keeps an open in-game review sheet mounted during a partial refresh', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1')];
    const view = renderMenu('/g/game-blobs');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Which d1/ }));
    expect(screen.getByRole('dialog', { name: /Topic d1/ })).toBeVisible();
    state.decisions = [];
    state.reviewLoading = true;
    view.rerender(
      <MemoryRouter initialEntries={['/g/game-blobs']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(screen.getByRole('dialog', { name: /Topic d1/ })).toBeVisible();
  });

  // On a shared device, a decision one creator opened must not stay on screen, answerable, for the next account.
  it('closes the open decision when another creator signs in', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1')];
    const view = renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Which d1/ }));
    expect(screen.getByRole('dialog', { name: /Topic d1/ })).toBeVisible();

    state.session = { data: { user: { id: 'user-2' } } };
    view.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('dialog', { name: /Topic d1/ })).not.toBeInTheDocument();

    // Nor does it come back when the first creator signs in again.
    state.session = { data: { user: { id: 'user-1' } } };
    view.rerender(
      <MemoryRouter initialEntries={['/games']}>
        <TestStudioMenu />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('dialog', { name: /Topic d1/ })).not.toBeInTheDocument();
  });

  it('groups jobs by game and distinguishes paused, parked, and playable work', () => {
    const paused = runningJob({
      id: 'job-paused',
      openRequestCount: 2,
      plan: { title: 'Choose the moon gate' },
      stage: 'paused',
      stageText: 'Waiting for your answer',
    });
    const parked = runningJob({
      id: 'job-parked',
      openRequestCount: 1,
      plan: { title: 'Paint the observatory' },
      stage: 'parked',
      stageText: 'Parked',
    });
    const playable = runningJob({
      id: 'job-playable',
      gameId: 'game-2',
      state: 'done',
      stage: 'done',
      stageText: 'Ready to try',
      progressPercent: 100,
      terminalAt: new Date().toISOString(),
      plan: { title: 'Prototype the forest' },
    });
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1'), decision('d2'), decision('d3')];
    state.jobs = {
      jobs: [paused, parked, playable],
      active: [paused, parked],
      games: [
        { id: 'game-1', title: 'Moon Vault' },
        { id: 'game-2', title: 'Forest Run' },
      ],
    };

    renderMenu('/games');

    const trigger = screen.getByRole('button', { name: 'Menu' });
    expect(trigger).toHaveAttribute('data-building', 'false');

    fireEvent.click(trigger);
    expect(screen.getByRole('button', { name: /Tasks, 3 open/ })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getByRole('list', { name: 'Build progress' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open activity views' })).toHaveAttribute('href', '/all/activity');
    const moon = screen.getByRole('group', { name: 'Moon Vault builds' });
    expect(moon).toHaveTextContent('Choose the moon gatePausedWaiting for your answer');
    expect(moon).toHaveTextContent('Paint the observatoryParked');
    const forest = screen.getByRole('group', { name: 'Forest Run builds' });
    expect(forest).toHaveTextContent('Ready to try');
    expect(screen.getByRole('button', { name: /Prototype the forest.*Finished.*Ready to try/ })).toHaveAttribute(
      'data-status',
      'finished',
    );
    expect(screen.getByRole('button', { name: /Prototype the forest.*Finished.*Ready to try/ })).toHaveAttribute(
      'data-success',
      'true',
    );
    // Core #2423: build rows are library rows with the library progress bar; the sheet's items are library rows.
    const finished = screen.getByRole('button', { name: /Prototype the forest.*Finished.*Ready to try/ });
    expect(finished).toHaveClass('ogm-glass-row', 'ogm-glass-menu-item');
    expect(finished.querySelector('.ogm-glass-progress')).toHaveClass('ogm-progress-done');
    expect(screen.getByRole('button', { name: 'Activity' })).toHaveClass('ogm-glass-menu-item');
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveClass('ogm-glass-orb');
  });

  it('pauses and resumes a filed build from its row, and offers nothing aiur cannot act on', async () => {
    // #662: the builds ring carries the same pause and resume as `gm build pause|resume`, both one aiur call.
    const building = runningJob({ aiurRepo: 'acme/games', aiurIssueNumber: 211, pausedReason: null });
    const held = runningJob({
      id: 'job-held',
      aiurRepo: 'acme/games',
      aiurIssueNumber: 212,
      pausedReason: 'admin',
      stage: 'paused',
      plan: { title: 'Paint the observatory' },
    });
    const budget = runningJob({
      id: 'job-budget',
      aiurRepo: 'acme/games',
      aiurIssueNumber: 213,
      state: 'paused_budget',
      pausedReason: 'budget_exhausted',
      plan: { title: 'Light the beacon' },
    });
    const reservation = runningJob({
      id: 'job-reservation',
      aiurRepo: 'acme/games',
      aiurIssueNumber: 214,
      state: 'paused_budget',
      pausedReason: 'over_reservation',
      plan: { title: 'Open the dam' },
    });
    const unfiled = runningJob({ id: 'job-unfiled', aiurIssueNumber: null, plan: { title: 'Dig the moat' } });
    state.session = { data: { user: { id: 'user-1' } } };
    state.jobs = {
      jobs: [building, held, budget, reservation, unfiled],
      active: [building, held, budget, reservation, unfiled],
      games: [{ id: 'game-1', title: 'Moon Vault' }],
    };
    jobControls.setJobPaused.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('daemon down'));
    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));

    expect(screen.getByRole('button', { name: /Light the beacon.*Paused: budget used up/ })).toHaveAttribute(
      'data-status',
      'paused',
    );
    expect(screen.getByRole('button', { name: /Open the dam.*Paused: over reservation/ })).toHaveAttribute(
      'data-status',
      'paused',
    );
    expect(screen.queryByRole('button', { name: 'Pause Light the beacon' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume Light the beacon' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause Dig the moat' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pause Build the moon gate' }));
    expect(jobControls.setJobPaused).toHaveBeenLastCalledWith('job-1', true);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause Build the moon gate' })).toBeEnabled(), {
      timeout: 10_000,
    });

    expect(screen.getByRole('button', { name: 'Resume Paint the observatory' })).toHaveClass('ogm-glass-orb');
    fireEvent.click(screen.getByRole('button', { name: 'Resume Paint the observatory' }));
    expect(jobControls.setJobPaused).toHaveBeenLastCalledWith('job-held', false);
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't resume");
  });

  it('opens the job’s conversation in a modal instead of leaving the screen', () => {
    const job = runningJob();
    state.session = { data: { user: { id: 'user-1' } } };
    state.jobs = { jobs: [job], active: [job], games: [{ id: 'game-1', title: 'Moon Vault' }] };
    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));

    fireEvent.click(screen.getByRole('button', { name: /Build the moon gate/ }));

    expect(screen.getByRole('dialog', { name: 'Build the moon gate' })).toBeVisible();
    expect(screen.getByText('conversation job-1')).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
  });

  it('opens the problem report under the row, sends it and folds the sheet, or closes it unsent', async () => {
    report.sendReport.mockResolvedValueOnce({ reportId: 'report' });
    renderMenu('/');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));

    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'What went wrong?' }), { target: { value: 'Gate stuck' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(screen.queryByRole('form', { name: 'Report a problem' })).not.toBeInTheDocument());
    expect(report.sendReport).toHaveBeenCalledWith({ text: 'Gate stuck' });
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('form', { name: 'Report a problem' })).not.toBeInTheDocument();
  });

  // A slow report must not close the sheet of the circle the creator tapped while it was sending.
  it('keeps another circle’s sheet open when a slow report finishes', async () => {
    let finish: () => void = () => undefined;
    report.sendReport.mockReturnValueOnce(
      new Promise<{ reportId: string }>((resolve) => (finish = () => resolve({ reportId: 'report' }))),
    );
    state.session = { data: { user: { id: 'user-1' } } };
    renderMenu('/new');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    vi.useFakeTimers();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Mute' }), { clientX: 0, clientY: 0 });
    act(() => vi.advanceTimersByTime(450));
    vi.useRealTimers();
    expect(screen.getByRole('slider', { name: 'Volume' })).toBeVisible();

    await act(async () => finish());

    expect(screen.getByRole('slider', { name: 'Volume' })).toBeVisible();
  });

  // Closing the report while a report is sending must not lose what was typed or that it failed.
  it('keeps the report text and its failure across closing and reopening it', async () => {
    let fail: () => void = () => undefined;
    report.sendReport.mockReturnValueOnce(new Promise<void>((_, reject) => (fail = () => reject(new Error('down')))));
    state.session = { data: { user: { id: 'user-1' } } };
    renderMenu('/');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'What went wrong?' }), { target: { value: 'Gate stuck' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await act(async () => fail());
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));

    const text = screen.getByRole('textbox', { name: 'What went wrong?' });
    expect(text).toHaveValue('Gate stuck');
    expect(text).toHaveAttribute('aria-invalid', 'true');
  });

  // Review drafts live in memory until sent; the next person signing in on the same device must not find them.
  it('clears unsent review drafts on sign out', async () => {
    state.session = { data: { user: { id: 'user-1' } } };
    auth.signOut.mockResolvedValueOnce(undefined);
    const draft = { command_id: 'cp_1', version: 1 } as GameCommand;
    const { result } = renderHook(() => ({ edit: useDeckDraft(draft)[1], draft: useReviewDraft(draft) }));
    act(() => result.current.edit({ type: 'judge', optionId: 'a', verdict: 'like' }));
    expect(result.current.draft.deck.cards).toHaveLength(1);
    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    openMore();

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(result.current.draft.deck.cards).toEqual([]));
  });

  it('keeps sign out retryable when the auth request fails', async () => {
    state.session = { data: { user: { id: 'user-1' } } };
    auth.signOut.mockRejectedValueOnce(new Error('offline'));
    renderMenu('/games');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    openMore();

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Sign out failed. Try again.'));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  });

  it('returns focus to the review row when the tablet deck closes', () => {
    state.session = { data: { user: { id: 'user-1' } } };
    state.decisions = [decision('d1')];
    renderMenu('/games');
    const trigger = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: /Tasks, 1 open/ }));
    const row = screen.getByRole('button', { name: /^Which d1/ });
    row.focus();
    fireEvent.click(row);

    fireEvent.click(within(screen.getByRole('dialog', { name: /Topic d1/ })).getByRole('button', { name: 'Close' }));

    expect(row).toHaveFocus();
  });

  it('closes on Escape and returns focus to the hamburger', () => {
    renderMenu('/games');
    const trigger = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();

    expect(fireEvent.keyDown(document, { key: 'Escape', cancelable: true })).toBe(false);

    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

function openMore() {
  if (document.querySelector('.studio-library-sheet')) return;
  if (!screen.queryByRole('button', { name: 'More' }))
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
  const more = screen.getByRole('button', { name: 'More' });
  if (more.getAttribute('aria-expanded') !== 'true') fireEvent.click(more);
}

function ringOf(circle: HTMLElement) {
  return circle.querySelector('.menu-circle-ring circle:nth-child(2)')?.getAttribute('stroke-dasharray');
}

function renderMenu(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TestStudioMenu />
    </MemoryRouter>,
  );
}

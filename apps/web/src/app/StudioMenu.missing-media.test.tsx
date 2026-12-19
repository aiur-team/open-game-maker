import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TaskItem } from '@ogm/contracts/browser';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { GameMenuProvider } from './GameMenu';
import { StudioMenu } from './StudioMenu';

const game = 'g_70000000-0000-4000-8000-000000000001';
const ids = ['dec_0000000000000001', 'dec_0000000000000002'];
const state = vi.hoisted(() => ({ tasks: [] as TaskItem[], reviews: [] as unknown[] }));
const api = vi.hoisted(() => vi.fn<(path: string, options?: unknown) => Promise<object>>(async () => ({})));
vi.mock('../lib/api/client', async (original) => ({ ...(await original<typeof import('../lib/api/client')>()), api }));
vi.mock('../features/build-chat/jobs', () => ({
  isTerminal: () => false,
  useMyJobs: () => ({ jobs: [], active: [], games: [] }),
  setJobPaused: vi.fn(),
}));
vi.mock('../features/worker-builds/useWorkers', () => ({
  useWorkers: () => ({ workers: [], feeds: [], error: false, loading: false }),
}));
vi.mock('../features/worker-builds/useAdminReviewGames', () => ({
  useAdminReviewGames: () => ({ data: undefined, isError: false, isLoading: false }),
}));
vi.mock('../features/worker-builds/useWorkerReviews', async (original) => ({
  ...(await original<typeof import('../features/worker-builds/useWorkerReviews')>()),
  useWorkerReviews: () => ({ reviews: state.reviews, error: false, loading: false }),
}));
vi.mock('../features/worker-builds/useWorkerFinishes', () => ({
  useWorkerFinishes: () => ({ finished: [], dismiss: vi.fn() }),
}));
vi.mock('../features/worker-builds/usePastTickets', () => ({
  usePastTickets: () => ({ tickets: [], error: false, loading: false }),
}));
vi.mock('../features/commands-inbox/commands', () => ({
  useCreatorCommands: () => ({ commands: [], sessions: [], denied: false }),
  answerCommand: vi.fn(),
}));
vi.mock('../features/game-menu/useTasks', () => ({
  useTasks: () => ({ tasks: state.tasks, error: false, loading: false, denied: false }),
}));
vi.mock('../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('../lib/sound', () => ({
  getVolume: () => 0.5,
  onChange: () => () => {},
  setMuted: vi.fn(),
  setVolume: vi.fn(),
  status: () => 'on',
}));
vi.mock('../routes/admin/api', () => ({
  useAdminMe: () => ({ data: { capability: 'creator', platformRole: 'none' }, attested: true }),
}));
vi.mock('../routes/games/useGames', () => ({ useGames: () => ({ data: [] }) }));
vi.mock('../features/executor-thread/thread', () => ({
  closeThread: vi.fn(),
  openThread: vi.fn(),
  useThreadAccess: () => false,
  useThreadPolling: vi.fn(),
  useThreadStore: (select: (value: { open: boolean }) => boolean) => select({ open: false }),
  useNewestThreadText: () => undefined,
  useUnreadReplies: () => 0,
}));

afterEach(() => {
  cleanup();
  api.mockClear();
  state.tasks = [];
  state.reviews = [];
});
function task(id: string, linked = false) {
  return TaskItem.parse({
    identity: { source: 'game', daemon: 'home', repo: 'fixture/home', ticket: '12', command_id: id, game_id: game },
    game_title: 'Home',
    command: {
      job_id: null,
      ticket: '12',
      title: 'Review',
      command_id: id,
      decision_id: id,
      version: 1,
      question: 'Which?',
      blocking: false,
      opened_at: '2026-12-16T00:00:00Z',
      ...(linked ? { review_round_id: 'round' } : {}),
      options: [
        { id: 'approved', label: 'A' },
        { id: 'needs_work', label: 'B' },
      ],
    },
  });
}
function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/all']}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('requests missing media for a verified Task, but not a linked review that already supplies media', async () => {
  state.tasks = [task(ids[0]!), task(ids[1]!, true)];
  state.reviews = [
    {
      kind: 'round',
      gameId: game,
      round: {
        id: 'round',
        ticket: '12',
        question: 'Which?',
        media: [{ kind: 'still', url: '/fixture.png' }],
      },
    },
  ];
  show();
  const query = new URLSearchParams({
    task_repo: 'fixture/home',
    task_daemon: 'home',
    task_ticket: '12',
    task_command: ids[0]!,
    task_version: '1',
  });
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(`/games/${game}/commands/${ids[0]}/missing-media?${query}`, { method: 'POST' }),
  );
  expect(api.mock.calls.some(([path]) => String(path).includes(`${ids[1]}/missing-media`))).toBe(false);
});

it('does not request missing media when the verified Task feed is empty', async () => {
  show();
  await waitFor(() => expect(api.mock.calls.some(([path]) => String(path).endsWith('/missing-media'))).toBe(false));
});

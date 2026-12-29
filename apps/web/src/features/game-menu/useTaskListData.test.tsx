import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TaskScope } from './taskScopes';
import { useTaskListData } from './useTaskListData';

const past = vi.hoisted(() => ({ games: [] as string[], error: false }));
vi.mock('../worker-builds/usePastTickets', () => ({
  usePastTickets: (games: { id: string }[]) => {
    past.games = games.map(({ id }) => id);
    return { tickets: [], error: past.error, loading: false };
  },
}));
vi.mock('../worker-builds/useWorkerReviews', () => ({ useWorkerReviews: () => ({ reviews: [] }) }));
vi.mock('../worker-builds/useWorkers', () => ({ useWorkers: () => ({ workers: [] }) }));
vi.mock('./useTaskScopeData', () => ({ useTaskScopeData: () => ({ history: [] }) }));
vi.mock('./useTaskImages', () => ({ useTaskImages: () => new Map() }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

beforeEach(() => Object.assign(past, { games: [], error: false }));

function list() {
  const client = new QueryClient();
  const invalidated = vi.spyOn(client, 'invalidateQueries');
  const { result } = renderHook(
    () =>
      useTaskListData({
        gameId: 'g1',
        creatorId: 'owner',
        // A shared game is listed, but only its owner may read its finished tasks.
        games: [{ id: 'g1' }, { id: 'g2' }, { id: 'shared' }],
        ownedGames: [{ id: 'g1' }, { id: 'g2' }],
        linked: false,
        jobs: [],
        workers: [],
        reviews: [],
        taskFeed: { tasks: [], denied: false } as unknown as Parameters<typeof useTaskListData>[0]['taskFeed'],
        error: false,
        incomplete: false,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  return {
    result,
    invalidated,
    open: (scope: TaskScope) =>
      act(() => {
        result.current.onOpenChange(true);
        result.current.props.onScopeChange(scope);
      }),
  };
}

it('reads no finished tasks until the list is open', () => {
  list();
  expect(past.games).toEqual([]);
});

it.each<[TaskScope, string[]]>([
  ['all', ['g1', 'g2']],
  ['game', ['g1']],
  // One chat is one task.
  ['chat', []],
])('reads the finished tasks a list of %s can show', (scope, games) => {
  const tasks = list();
  tasks.open(scope);
  expect(past.games).toEqual(games);
});

// Every game's list names the game on its past requests, so only one game's list needs their rounds.
it("reads a game's newest rounds only for its own open list", async () => {
  const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ rounds: [{ id: 'r1' }] }));
  const tasks = list();
  tasks.open('all');
  expect(asked.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('review-rounds'))).toEqual([]);
  tasks.open('game');
  await vi.waitFor(() => expect(tasks.result.current.props.gameRounds).toEqual([{ id: 'r1' }]));
  expect(asked.mock.calls.some(([url]) => String(url).includes('/games/g1/review-rounds'))).toBe(true);
  asked.mockRestore();
});

// Without this the button for them was simply missing, as if the game had never finished a task.
it('passes on that finished tasks could not be read, and reads them again on request', () => {
  past.error = true;
  const tasks = list();
  tasks.open('game');
  expect(tasks.result.current.props).toMatchObject({ unreadTasks: 'past tasks', error: false });
  act(() => tasks.result.current.props.onRetry());
  expect(tasks.invalidated).toHaveBeenCalledWith({ queryKey: ['completed-tickets'] });
});

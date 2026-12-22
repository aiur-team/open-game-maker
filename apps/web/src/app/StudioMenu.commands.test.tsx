import { cleanup, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { GameMenuProvider } from './GameMenu';
import { StudioMenu } from './StudioMenu';

const state = vi.hoisted(() => ({
  me: undefined as Record<string, unknown> | undefined,
  calls: { creator: [] as unknown[], review: [] as unknown[], core: [] as unknown[], thread: [] as unknown[] },
}));
const empty = { commands: [], targets: [], sessions: [], error: false, loading: false };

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
vi.mock('../features/worker-builds/useWorkerReviews', () => ({
  useWorkerReviews: () => ({ reviews: [], error: false, loading: false }),
}));
vi.mock('../features/worker-builds/useWorkerFinishes', () => ({
  useWorkerFinishes: () => ({ finished: [], dismiss: vi.fn() }),
}));
vi.mock('../features/worker-builds/usePastTickets', () => ({
  usePastTickets: () => ({ tickets: [], error: false, loading: false }),
}));
vi.mock('../features/commands-inbox/commands', () => ({
  useCreatorCommands: (creatorId: unknown) => (state.calls.creator.push(creatorId), empty),
  useCreatorReviewCommands: (creatorId: unknown) => (state.calls.review.push(creatorId), empty),
  useCoreReviewCommands: (creatorId: unknown) => (state.calls.core.push(creatorId), empty),
}));
vi.mock('../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u_member' } } }) }));
vi.mock('../routes/admin/api', () => ({ useAdminMe: () => ({ data: state.me, attested: true }) }));
vi.mock('../features/executor-thread/thread', () => ({
  closeThread: vi.fn(),
  openThread: vi.fn(),
  useThreadAccess: (creatorId: unknown) => (state.calls.thread.push(creatorId), false),
  useThreadPolling: (creatorId: unknown) => state.calls.thread.push(creatorId),
  useThreadStore: (select: (state: { open: boolean }) => boolean) => select({ open: false }),
  useNewestThreadText: () => undefined,
  useUnreadReplies: () => 0,
}));

afterEach(() => {
  cleanup();
  state.me = undefined;
  state.calls = { creator: [], review: [], core: [], thread: [] };
});

function renderMenu() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/all']}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return [...new Set(Object.values(state.calls).flat())];
}

const creator = { capability: 'creator', platformRole: 'none' };

// #1782: a creator who is not the instance owner polled /me/commands and /me/core-commands into 403s on every
// game page, and the production game-health matrix counted each one as a P0 failure. The Executor thread did the same
// to /me/executor/thread. The owner must keep the inbox, including against an API that predates the field.
it('asks for Commands and the Executor thread only once the API says this creator may read them', () => {
  const principals = (me: Record<string, unknown> | undefined) => {
    cleanup();
    state.me = me;
    state.calls = { creator: [], review: [], core: [], thread: [] };
    return renderMenu();
  };
  expect(principals({ ...creator, commandOwner: false })).toEqual([undefined]);
  expect(principals(undefined)).toEqual([undefined]);
  expect(principals({ ...creator, commandOwner: true })).toContain('u_member');
  expect(principals(creator)).toContain('u_member');
});

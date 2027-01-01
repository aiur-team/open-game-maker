import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import { ConversationReviews } from './ConversationReviews';

const api = vi.hoisted(() => vi.fn());
const active = vi.hoisted(() => ({ reviews: [] as import('./useWorkerReviews').WorkerReview[] }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 'session' } } }),
}));
vi.mock('./TicketScenes', () => ({ TicketScenes: () => null }));
vi.mock('./useWorkerReviews', () => ({
  useWorkerReviews: () => ({ reviews: active.reviews, loading: false, error: false }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  active.reviews = [];
  api.mockReset();
});

function showReviews() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  return client;
}

const round = { id: 'r', ticket: '12', question: 'Which doors?', media: [], postedAt: '2026-01-01T00:00:00Z' };
/** An open round with a Command of its own. */
const asked = { kind: 'round' as const, gameId: 'g', round: { ...round, commandIds: ['d'] } };
const decided = { ...round, verdict: 'approved', verdictAt: '2026-01-02T00:00:00Z' };

// The reads of a task come back in any order. In between a request must not show as another card, or an answer twice.
it('holds a round back until its Commands and the saved answers are read', async () => {
  const rounds = [
    { ...decided, id: 'oldest', question: 'Oldest round' },
    { ...decided, id: 'earlier', question: 'Earlier round', commandIds: ['e'] },
  ];
  active.reviews = [asked];
  const answer: Record<string, (value: object) => void> = {};
  api.mockImplementation((path: string) =>
    path.includes('review-rounds') ? { rounds } : new Promise((resolve) => (answer[path.split('/').at(-1)!] = resolve)),
  );
  showReviews();
  expect(await screen.findByText('Oldest round')).toBeVisible();
  expect(screen.queryByText('Earlier round')).toBeNull();
  await act(async () => answer.reviews!({ reviews: [] }));
  expect(await screen.findByText('Earlier round')).toBeVisible();
  expect(screen.queryByText('Which doors?')).toBeNull();
  // A Command that is not among them leaves its round to answer.
  await act(async () => answer.commands!({ commands: [] }));
  expect(await screen.findByRole('region', { name: 'Review for task 12' })).toBeVisible();
});

// Who may not read a game's Commands is refused on every poll. What is on screen must not leave and come back each time.
it('keeps the rounds on screen while a refused read is repeated', async () => {
  const rounds = [{ ...decided, id: 'earlier', question: 'Earlier round', commandIds: ['e'] }];
  active.reviews = [asked];
  let read = () => Promise.reject(new ApiError(403, { error: 'forbidden' }));
  api.mockImplementation((path: string) => (path.includes('review-rounds') ? { rounds } : read()));
  const client = showReviews();
  const open = await screen.findByRole('region', { name: 'Review for task 12' });
  const earlier = await screen.findByText('Earlier round');
  read = () => new Promise(() => {});
  const reads = ['conversation-commands', 'game-review-ledger'].map((key) => ({ queryKey: [key, 'owner', 'g'] }));
  await act(async () => {
    for (const again of reads) void client.refetchQueries(again);
    await new Promise((shown) => setTimeout(shown, 1)); // The query tells its readers on the next timer.
  });
  expect(reads.map((again) => client.isFetching(again))).toEqual([1, 1]);
  expect(open).toBeInTheDocument();
  expect(earlier).toBeInTheDocument();
});

// A phone that slept during the read may never get its answer.
it('shows a round whose Commands never answer once the wait is over', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  active.reviews = [asked];
  api.mockImplementation((path: string) =>
    path.includes('review-rounds')
      ? { rounds: [] }
      : path.includes('/commands')
        ? new Promise(() => {})
        : { reviews: [] },
  );
  showReviews();
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(screen.queryByText('Which doors?')).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  expect(screen.getByRole('region', { name: 'Review for task 12' })).toBeVisible();
});

// Issue 5185: a maker who may not read the lists is refused once, not every 30 s.
it('does not ask again for a list that was refused', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.mockImplementation((path: string) =>
    path.includes('review-rounds') ? { rounds: [] } : Promise.reject(new ApiError(403, { error: 'forbidden' })),
  );
  showReviews();
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  const refused = () => api.mock.calls.filter(([path]) => /\/(commands|reviews)$/.test(String(path))).length;
  expect(refused()).toBe(2);
  await act(() => vi.advanceTimersByTimeAsync(61_000));
  expect(refused()).toBe(2);
});

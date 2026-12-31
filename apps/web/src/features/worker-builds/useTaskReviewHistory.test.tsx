import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TaskItem } from '@ogm/contracts/browser';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useTaskReviewHistory } from './useTaskReviewHistory';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({ api }));
const game = 'g_00000000-0000-4000-8000-000000000002';
const id = 'dec_0000000000000002';
const buildId = 'preview-00000000-0000-4000-8000-000000000001';
const task = TaskItem.parse({
  identity: { source: 'game', daemon: 'game', repo: 'org/game', ticket: '42', command_id: id, game_id: game },
  game_title: 'Game',
  command: {
    job_id: null,
    ticket: '42',
    title: 'Review',
    command_id: id,
    decision_id: id,
    review_round_id: 'round-1',
    version: 1,
    question: 'How is it?',
    blocking: false,
    opened_at: '2026-12-16T00:00:00Z',
    options: [
      { id: 'approved', label: 'Looks right' },
      { id: 'needs_work', label: 'Needs work' },
    ],
  },
});

it('loads only the still-live Task’s historical round and its exact preview', async () => {
  api.mockImplementation(async (path: string) =>
    path.includes('/review-rounds?')
      ? {
          rounds: [
            { id: 'round-1', ticket: '42', verdict: 'approved', buildId, question: 'How is it?', media: [] },
            { id: 'unrelated', ticket: '42', verdict: 'approved', question: 'Old', media: [] },
          ],
        }
      : { preview: { ticket: '42', buildId, createdAt: '2026-12-16T00:00:00Z' } },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender, unmount } = renderHook(({ tasks }) => useTaskReviewHistory(tasks, [], 'creator'), {
    wrapper,
    initialProps: { tasks: [task] },
  });
  await waitFor(() =>
    expect(result.current.reviews).toMatchObject([
      { kind: 'preview', gameId: game, round: { id: 'round-1' }, preview: { buildId } },
    ]),
  );
  expect(api).toHaveBeenCalledWith(`/games/${game}/previews/42/${buildId}/task?commandId=${id}`, {
    signal: expect.any(AbortSignal),
  });
  rerender({ tasks: [] });
  expect(result.current.reviews).toEqual([]);
  unmount();
  client.clear();
});

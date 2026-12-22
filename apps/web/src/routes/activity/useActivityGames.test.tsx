import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

import { buildChatJob } from '../../features/build-chat/test-fixtures';
import { ApiError } from '../../lib/api/client';
import { useActivityGames, useActivityJobs } from './useActivityGames';

const list = vi.hoisted(() => ({
  games: [{ id: 'own', title: 'Own', ownerId: 'owner' }],
  isError: false,
  error: null as unknown,
}));
vi.mock('../../features/build-chat/jobs', () => ({ useMyJobs: () => list }));
vi.mock('../../features/worker-builds/useAdminReviewGames', () => ({ useAdminReviewGames: () => ({ data: null }) }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('../admin/api', () => ({
  useAdminMe: () => ({ attested: true, data: { capability: 'creator', platformRole: 'none' } }),
}));

// Activity closes the chat of a game that is not on this list.
it('keeps the games while their list gets no answer, until it is refused', () => {
  const { result, rerender } = renderHook(useActivityGames);
  const afterError = (error: Error) => {
    Object.assign(list, { isError: true, error });
    rerender();
    return result.current.games.map(({ id }) => id);
  };
  expect(afterError(new TypeError('Failed to fetch'))).toEqual(['own']);
  expect(afterError(new ApiError(503, null))).toEqual(['own']);
  expect(afterError(new ApiError(403, null))).toEqual([]);
  expect(afterError(new TypeError('Failed to fetch'))).toEqual([]);
});

it("keeps an administrator's list of tasks while it gets no answer, until it is refused", async () => {
  const job = buildChatJob({ id: 'j_theirs', gameId: 'theirs' });
  let answer = async (): Promise<Response> => Response.json({ jobs: [job] });
  vi.stubGlobal('fetch', async () => answer());
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(
    () => {
      const activity = useActivityGames();
      return useActivityJobs([{ id: 'theirs' }], {
        ...activity,
        allGames: { ...activity.allGames, data: { games: [] } },
      });
    },
    { wrapper },
  );
  const tasks = () => result.current.list.map(({ id }) => id);
  await waitFor(() => expect(tasks()).toEqual(['j_theirs']));
  const askAgain = async (next: typeof answer) => {
    answer = next;
    await act(() => client.refetchQueries({ queryKey: ['activity-jobs'] }));
    // The screen hears of the answer a moment after the request ends.
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    return tasks();
  };
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  expect(await askAgain(lost)).toEqual(['j_theirs']);
  expect(await askAgain(async () => new Response(null, { status: 502 }))).toEqual(['j_theirs']);
  expect(await askAgain(async () => new Response(null, { status: 403 }))).toEqual([]);
  expect(await askAgain(lost)).toEqual([]);
  vi.unstubAllGlobals();
});

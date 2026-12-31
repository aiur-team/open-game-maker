import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useMyJobs } from '../../features/build-chat/jobs';
import { useThreadAccess } from '../../features/executor-thread/thread';
import { useBuildOrder } from '../../features/worker-builds/useBuildOrder';
import { forgetRefusals } from '../../lib/api/poll-access';
import { useActivityArtifacts } from '../activity/useActivityGames';
import { useActiveJobs } from './useActiveJobs';
import { useBranches } from './useBranches';
import { useGames } from './useGames';
import { useModerationDirectory } from './useModerationDirectory';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 's_1' } } }),
}));
vi.mock('../admin/api', async (original) => ({
  ...(await original<typeof import('../admin/api')>()),
  useAdminMe: () => ({ attested: true, data: { capability: 'creator', platformRole: 'admin' } }),
}));

/** What only gets asked for once, unless something is being built. */
const reads: [string, () => unknown][] = [
  ['the games', () => useGames('creator').data],
  ['their builds', () => useMyJobs().data],
  ['the builds in progress', () => useActiveJobs().data],
  ["a game's versions", () => useBranches('g_1').data],
  ['the pictures in Activity', () => useActivityArtifacts([{ gameId: 'g_1', page: 0 }], 'owner')[0]!.data],
  ["a game's build orders", () => hasBuildOrders(useBuildOrder('g_1', 'owner', undefined))],
  ["the administrator's list", () => !useModerationDirectory([], scope, null).directoryFailed],
  ['whether the agent can be asked', () => useThreadAccess('owner', 's_1')],
];
const hasBuildOrders = ({ loading, error }: ReturnType<typeof useBuildOrder>) => !loading && !error;
const scope = { userId: 'owner', sessionId: 's_1' };

type Answer = () => Promise<Response>;
const lost: Answer = () => Promise.reject(new TypeError('Failed to fetch'));
const everything: Answer = async () =>
  Response.json({ games: [], jobs: [], branches: [], rounds: [], features: [], source: 'on' });

let answer: Answer;
let asked: number;
let client: QueryClient;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  forgetRefusals();
  asked = 0;
  client = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
  vi.stubGlobal('fetch', async () => {
    asked += 1;
    return answer();
  });
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

it.each(reads)('asks for %s again until there is an answer, and then no more', async (_what, useRead) => {
  answer = lost;
  const { result } = renderHook(useRead, { wrapper });
  await wait(100_000);
  expect(result.current).toBeFalsy();
  expect(asked).toBeLessThan(10);
  answer = everything;
  await wait(31_000);
  expect(result.current).toBeTruthy();
  const until = asked;
  await wait(120_000);
  expect(asked).toBe(until);
});

it.each(reads)('gives up on a silent request for %s and asks again', async (_what, useRead) => {
  answer = () => new Promise(() => {});
  const { result } = renderHook(useRead, { wrapper });
  await wait(45_000);
  answer = everything;
  await wait(61_000);
  expect(result.current).toBeTruthy();
});

it.each(reads)('asks for %s no more once that is refused', async (_what, useRead) => {
  answer = async () => Response.json({ error: 'forbidden' }, { status: 403 });
  renderHook(useRead, { wrapper });
  await wait(5_000);
  const until = asked;
  expect(until).toBeGreaterThan(0);
  await wait(120_000);
  expect(asked).toBe(until);
});

it('asks again for the builds of one game whose first read got no answer', async () => {
  const build = (gameId: string) => ({ id: gameId, gameId, creatorId: 'owner', state: 'done', updatedAt: gameId });
  let gap = true;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/games')) return Response.json({ games: ['g_1', 'g_2'].map((id) => ({ id, ownerId: 'owner' })) });
    if (url.endsWith('g_2') && gap) return lost();
    return Response.json({ jobs: [build(url.slice(-3))] });
  });
  const { result } = renderHook(() => useMyJobs().jobs, { wrapper });
  await wait(5_000);
  expect(result.current).toHaveLength(1);
  gap = false;
  await wait(30_000);
  expect(result.current).toHaveLength(2);
});

it('asks again for a build order whose own read got no answer', async () => {
  let gap = true;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    if (String(input).endsWith('/build-order')) return Response.json({ features: ['roads'] });
    return gap ? lost() : Response.json({});
  });
  renderHook(() => useBuildOrder('g_1', 'owner', undefined), { wrapper });
  await wait(5_000);
  expect(client.getQueryState(['build-order', 'owner', 'g_1', 'roads'])?.status).toBe('error');
  gap = false;
  await wait(30_000);
  expect(client.getQueryState(['build-order', 'owner', 'g_1', 'roads'])?.status).toBe('success');
});

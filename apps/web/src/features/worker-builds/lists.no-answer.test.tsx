import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { forgetRefusals } from '../../lib/api/poll-access';
import { useTasks } from '../game-menu/useTasks';
import { usePastTickets } from './usePastTickets';
import { useWorkerReviews } from './useWorkerReviews';
import { useWorkers } from './useWorkers';

type Answer = () => Promise<Response>;
const says =
  (body: object, status = 200): Answer =>
  async () =>
    Response.json(body, { status });
const lost: Answer = () => Promise.reject(new TypeError('Failed to fetch'));

const command = { ticket: '12', decision_id: 'dec_0000000000000001' };
const task = {
  identity: { source: 'core', daemon: 'pc', repo: 'org/core', ticket: '12', command_id: command.decision_id },
  command: {
    ...command,
    job_id: null,
    title: 'Forest',
    command_id: command.decision_id,
    version: 1,
    question: 'Which one?',
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    blocking: false,
    opened_at: '2026-12-16T00:00:00.000Z',
  },
};
/** A request that is never answered and never fails. */
const silent: Answer = () => new Promise(() => {});
const past = { ticket: '12', title: 'Forest', closedAt: '2026-12-01', outcome: 'Completed', url: '' };

/** Every list, what the server answers for it, and what the screen gets. */
const games = [{ id: 'g_1' }];
const lists: [string, object, () => { rows: unknown[]; error: boolean }][] = [
  [
    'the running tasks',
    { workers: [{ ticket: '12', title: 'Forest' }] },
    () => {
      const { workers, error } = useWorkers(games, undefined, 'owner');
      return { rows: workers, error };
    },
  ],
  [
    'the finished tasks',
    { tickets: [past] },
    () => {
      const { tickets, error } = usePastTickets(games, 'owner');
      return { rows: tickets, error };
    },
  ],
  [
    'the reviews',
    { rounds: [{ id: 'r', ticket: '12', question: null, media: [] }], previews: [] },
    () => {
      const { reviews, error } = useWorkerReviews(games, 'owner');
      return { rows: reviews, error };
    },
  ],
  [
    'the open questions',
    { tasks: [task], incomplete: false },
    () => {
      const { tasks, error } = useTasks('owner', 's_1');
      return { rows: tasks, error };
    },
  ],
];

let answer: Answer;
let client: QueryClient;
beforeEach(() => {
  vi.useFakeTimers();
  forgetRefusals();
  client = new QueryClient();
  vi.stubGlobal('fetch', async () => answer());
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

it.each(lists)('keeps %s while they get no answer', async (what, body, useList) => {
  answer = says(body);
  const { result } = renderHook(useList, { wrapper });
  await wait(1_000);
  expect(result.current).toMatchObject({ rows: [expect.anything()], error: false });
  for (const nothing of [lost, says({}, 502), says({}, 503)]) {
    answer = nothing;
    await wait(61_000);
    expect(result.current.rows).toHaveLength(1);
    // Activity says for so long that some of it is missing. The Tasks window has nothing to say.
    expect(result.current.error).toBe(what.endsWith('tasks'));
  }
  answer = says(body);
  await wait(61_000);
  expect(result.current).toMatchObject({ rows: [expect.anything()], error: false });
});

it.each(lists)('says that %s did not load at first, and has them within 30 seconds', async (_what, body, useList) => {
  answer = lost;
  const { result } = renderHook(useList, { wrapper });
  await wait(5_000);
  expect(result.current).toMatchObject({ rows: [], error: true });
  answer = says(body);
  await wait(30_000);
  expect(result.current).toMatchObject({ rows: [expect.anything()], error: false });
});

it.each(lists)('gives up on a silent request for %s and asks again', async (_what, body, useList) => {
  answer = silent;
  const { result } = renderHook(useList, { wrapper });
  await wait(21_000);
  expect(result.current).toMatchObject({ rows: [], error: true });
  answer = says(body);
  await wait(61_000);
  expect(result.current).toMatchObject({ rows: [expect.anything()], error: false });
});

it.each(lists.filter(([what]) => what !== 'the reviews'))(
  'empties %s when they are refused, and a gap after that brings nothing back',
  async (_what, body, useList) => {
    answer = says(body);
    const { result } = renderHook(useList, { wrapper });
    await wait(1_000);
    answer = says({ error: 'forbidden' }, 403);
    await wait(61_000);
    expect(result.current.rows).toEqual([]);
    answer = lost;
    await wait(61_000);
    expect(result.current.rows).toEqual([]);
  },
);

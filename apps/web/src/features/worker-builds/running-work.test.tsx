import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GARDEN, HARBOUR, WORK_CASES, type WorkAnswer, type WorkCase } from './running-work.testing';
import { useWorkers } from './useWorkers';

type Answers = Record<string, WorkAnswer | number>;
let answers: Answers;
let asked: string[];
let client: QueryClient;
beforeEach(() => {
  asked = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const { pathname } = new URL(String(input), location.origin);
    asked.push(`${init?.method ?? 'GET'} ${pathname}`);
    const answer = answers[pathname.split('/').at(-2)!] ?? { workers: [] };
    return typeof answer === 'number'
      ? Response.json({ error: 'forbidden' }, { status: answer })
      : Response.json(answer);
  });
});
afterEach(() => {
  client.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The rows every list of running work starts from: the menu, a game's Activity, the task window. */
async function read(given: Answers) {
  answers = given;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const games = [GARDEN, HARBOUR].filter((id) => id in given).map((id) => ({ id }));
  const { result } = renderHook(() => useWorkers(games, undefined, 'owner'), { wrapper });
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result;
}
type Read = Awaited<ReturnType<typeof read>>['current'];
const shown = ({ workers, activity, failed }: Read) => {
  expect(activity.map(({ gameId, worker }) => `${gameId}:${worker.ticket}`)).toEqual(workers.map((row) => row.ticket));
  return { rows: workers.map(({ ticket, title }) => `${ticket} ${title}`), failed };
};

const TODAY: Record<WorkCase, { rows: string[]; failed: string[] }> = {
  'two games with one ticket number': { rows: ['g_garden:7 Gate', 'g_harbour:7 Pier'], failed: [] },
  'a repeated row': { rows: ['g_garden:7 Gate', 'g_garden:7 Gate', 'g_garden:8 Sky'], failed: [] },
  'one ticket told in two ways': { rows: ['g_garden:7 Gate', 'g_garden:7 Gate, changed'], failed: [] },
  'a partial page': { rows: ['g_garden:7 Gate'], failed: [GARDEN] },
  'an old copy of the tracker': { rows: ['g_garden:7 Gate'], failed: [GARDEN] },
  'one game refused': { rows: ['g_garden:7 Gate', 'g_garden:8 Sky'], failed: [HARBOUR] },
  'all refused': { rows: [], failed: [GARDEN, HARBOUR] },
  'a held and a blocked ticket': { rows: ['g_garden:7 Gate', 'g_garden:8 Sky'], failed: [] },
  'a ticket whose state is not known': { rows: ['g_garden:7 Gate', 'g_garden:8 Sky'], failed: [] },
};
const cases = Object.keys(WORK_CASES) as WorkCase[];

it.each(cases)('shows today: %s', async (name) => {
  expect(shown((await read(WORK_CASES[name])).current)).toEqual(TODAY[name]);
});

it('takes the rows of a game away when it is refused', async () => {
  const result = await read(WORK_CASES['two games with one ticket number']);
  answers = { ...answers, [HARBOUR]: 403 };
  await act(() => client.refetchQueries());
  await waitFor(() => expect(shown(result.current)).toEqual({ rows: ['g_garden:7 Gate'], failed: [HARBOUR] }));
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { runningWork, shownWork, workSnapshot } from './running-work';
import { GARDEN, HARBOUR, WORK_CASES, type WorkAnswer, type WorkCase } from './running-work.testing';
import { useWorkers } from './useWorkers';

const aiur = vi.hoisted(() => ({ calls: 0, broken: undefined as undefined | (() => unknown) }));
vi.mock('@aiur/build-activity-board/selection', async (original) => {
  const real = await original<typeof import('@aiur/build-activity-board/selection')>();
  return {
    projectActivity: (input: Parameters<typeof real.projectActivity>[0]) => {
      aiur.calls += 1;
      return aiur.broken ? aiur.broken() : real.projectActivity(input);
    },
  };
});

type Answers = Record<string, WorkAnswer | number>;
let answers: Answers;
let asked: string[];
let client: QueryClient;
beforeEach(() => {
  asked = [];
  aiur.calls = 0;
  aiur.broken = undefined;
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

const switchOn = () => vi.stubEnv('VITE_AIUR_RUNNING_WORK', '1');
/** What the API would have to send for the package to hold a page. Made up here. */
const told = (page: WorkAnswer): WorkAnswer => ({
  ...page,
  grant: 'access-1',
  revision: 'work-1',
  workers: page.workers.map((row) => ({ generation: '1', ...row })),
});
const toldAll = (given: Answers): Answers =>
  Object.fromEntries(
    Object.entries(given).map(([game, answer]) => [game, typeof answer === 'number' ? answer : told(answer)]),
  );

it.each(cases)('shows today: %s', async (name) => {
  expect(shown((await read(WORK_CASES[name])).current)).toEqual(TODAY[name]);
  expect(aiur.calls).toBe(0);
});

it.each(cases)('shows the same with the switch on, for what the API sends now: %s', async (name) => {
  switchOn();
  expect(shown((await read(WORK_CASES[name])).current)).toEqual(TODAY[name]);
  expect(aiur.calls).toBe(0);
});

it.each(cases)('lists with the package, once generation, grant and revision are known: %s', async (name) => {
  switchOn();
  const once = { rows: ['g_garden:7 Gate', 'g_garden:8 Sky'], failed: [] };
  expect(shown((await read(toldAll(WORK_CASES[name]))).current)).toEqual(
    name === 'a repeated row' ? once : TODAY[name],
  );
});

it.each<[string, () => unknown]>([
  [
    'throws',
    () => {
      throw new Error('broken');
    },
  ],
  ['gives nothing', () => ({ rows: [], sources: [], complete: false })],
  ['answers in another shape', () => undefined],
])('shows today when the package %s', async (_what, broken) => {
  switchOn();
  aiur.broken = broken;
  for (const name of ['two games with one ticket number', 'a repeated row'] as const) {
    expect(shown((await read(toldAll(WORK_CASES[name]))).current)).toEqual(TODAY[name]);
    client.clear();
  }
  expect(aiur.calls).toBeGreaterThan(0);
});

it.each([
  ['off', () => undefined],
  ['on', switchOn],
])('takes the rows of a game away when it is refused, with the switch %s', async (_, set) => {
  set();
  const result = await read(toldAll(WORK_CASES['two games with one ticket number']));
  answers = { ...answers, [HARBOUR]: 403 };
  await act(() => client.refetchQueries());
  await waitFor(() => expect(shown(result.current)).toEqual({ rows: ['g_garden:7 Gate'], failed: [HARBOUR] }));
  expect(asked).toHaveLength(4);
  expect(new Set(asked)).toEqual(new Set([GARDEN, HARBOUR].map((game) => `GET /api/v1/games/${game}/workers`)));
});

const NOW = 1_800_000_000_000;
const page = (name: WorkCase) => told((WORK_CASES[name] as Answers)[GARDEN] as WorkAnswer);
const board = (name: WorkCase) => runningWork(GARDEN, page(name), NOW, NOW)?.board;

it('keeps both openings of a reopened ticket apart', () => {
  const [gate] = page('a partial page').workers;
  const workers = [gate!, { ...gate!, generation: '2', title: 'Gate, reopened' }];
  const result = runningWork(GARDEN, { ...page('a partial page'), workers }, NOW, NOW);
  expect(result?.workers).toEqual(workers);
});

it('says what it does not know instead of filling it in', () => {
  const held = board('a held and a blocked ticket')!;
  expect(held.rows.map(({ paused, blocked, stalled, provider }) => ({ paused, blocked, stalled, provider }))).toEqual([
    { paused: true, blocked: null, stalled: null, provider: null },
    { paused: false, blocked: true, stalled: null, provider: null },
  ]);
  expect(held.complete).toBe(false);
  expect(held.sources[0]!.reasons).toEqual(['jobs unavailable', 'graph unavailable', 'attempts unavailable']);
  expect(board('a partial page')!.sources[0]!.reasons).toContain('partial coverage');
  expect(board('an old copy of the tracker')!.sources[0]!.reasons).toContain('partial coverage');
});

it.each(['grant', 'revision'] as const)('gives the package nothing without a %s', (part) => {
  expect(workSnapshot(GARDEN, { ...page('a repeated row'), [part]: undefined }, NOW)).toBeUndefined();
});

it("hands today's rows on untouched while it is off", () => {
  const given = page('a repeated row');
  expect(shownWork(GARDEN, given, NOW)).toBe(given.workers);
});

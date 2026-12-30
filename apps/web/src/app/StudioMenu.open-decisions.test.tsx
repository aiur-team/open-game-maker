import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  CASES,
  GARDEN,
  HARBOUR,
  tasksOf,
  type Case,
  type OpenPage,
} from '../features/commands-inbox/open-decisions.testing';
import { closeThread, openThread } from '../features/executor-thread/thread';
import { forgetRefusals } from '../lib/api/poll-access';
import { GameMenuProvider } from './GameMenu';
import { queryClient } from './query';
import { StudioMenu } from './StudioMenu';

const aiur = vi.hoisted(() => ({ broken: false }));
vi.mock('@aiur/attention-inbox/inbox', async (original) => {
  const real = await original<typeof import('@aiur/attention-inbox/inbox')>();
  return {
    inbox: (...input: Parameters<typeof real.inbox>) => {
      if (aiur.broken) throw new Error('broken');
      return real.inbox(...input);
    },
  };
});

const games = [GARDEN, HARBOUR].map((id, n) => ({
  id,
  title: ['Garden', 'Harbour'][n],
  ownerId: 'owner',
  slug: null,
}));
let page: OpenPage | number;
let asked: string[];

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-20T12:00:00.000Z') });
  asked = [];
  aiur.broken = false;
  forgetRefusals();
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input), location.origin);
    const path = pathname.replace('/api/v1', '');
    // The sign-in library checks the session on its own clock.
    if (pathname !== '/auth/get-session') asked.push(`${init?.method ?? 'GET'} ${path}`);
    if (pathname === '/auth/get-session') return Response.json({ user: { id: 'owner' }, session: { id: 'session' } });
    if (typeof page === 'number' && ['/me/commands', '/me/tasks'].includes(path))
      return Response.json({ error: 'forbidden' }, { status: page });
    const answers: Record<string, unknown> = {
      '/me': { user: { id: 'owner' }, capability: 'creator', platformRole: 'none', commandOwner: true },
      '/games': { games },
      '/me/commands': page,
      '/me/tasks': typeof page === 'number' ? undefined : tasksOf(page),
      '/me/executor/thread': { source: 'on' },
      '/me/executor/thread/messages': { messages: [], next_after: 0, queued: [] },
    };
    return Response.json(answers[path] ?? { jobs: [], workers: [] });
  });
});
afterEach(async () => {
  act(closeThread);
  cleanup();
  queryClient.clear();
  // The sign-in library lets go of the session a second after its last reader.
  await vi.advanceTimersByTimeAsync(2_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** The number on the menu, the rows that wait on the creator, and the cards in the agent's chat. */
type Shown = { badge: number; list: string[]; cards: string[] };
const texts = (selector: string) => [...document.querySelectorAll(selector)].map((node) => node.textContent);
const shown = (): Shown => ({
  badge: Number(/^\d+/.exec(document.querySelector('#studio-menu-requests')?.textContent ?? '0')?.[0]),
  list: texts('#studio-menu-jobs [data-action-needed] strong') as string[],
  cards: texts('.build-chat-row.command strong') as string[],
});
async function openMenu(answer: OpenPage | number): Promise<Shown> {
  page = answer;
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/all']}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await wait(3_000);
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
  act(openThread);
  await wait(1_000);
  return shown();
}

// The number comes from /me/tasks, the rows and the cards from /me/commands. They are two reads of the same decisions.
const same = (...titles: string[]): Shown => ({ badge: titles.length, list: titles, cards: titles });
const TODAY: Record<Case, Shown> = {
  'two games with one ticket number': same('Gate', 'Pier'),
  'several questions on one ticket': same('Gate', 'Sky'),
  'a repeated row': { badge: 2, list: ['Gate', 'Gate', 'Sky'], cards: ['Gate', 'Gate', 'Sky'] },
  'a partial page': same('Gate'),
  'two versions at once': { badge: 1, list: ['Gate', 'Gate, changed'], cards: ['Gate', 'Gate, changed'] },
  'one game refused': same('Gate', 'Sky'),
  'a reopened ticket': same('Gate', 'Gate after reopening'),
  'a decision without a job, and one with': same('Gate', 'Sky'),
  'a decision without a ticket': { badge: 1, list: ['Gate', 'Sky'], cards: ['Gate', 'Sky'] },
  'a blocking decision before an older one': same('Sky', 'Gate'),
};
const cases = Object.keys(CASES) as Case[];

/** With the switch on. A case that is not named shows the same as today. */
const WITH_AIUR: Partial<Record<Case, Shown>> = {
  'a repeated row': same('Gate', 'Sky'),
  'two versions at once': same('Gate, changed'),
  'a blocking decision before an older one': same('Gate', 'Sky'),
};
const switchOn = () => vi.stubEnv('VITE_AIUR_OPEN_DECISIONS', '1');

it.each(cases)('shows today: %s', async (name) => {
  expect(await openMenu(CASES[name])).toEqual(TODAY[name]);
});

it.each(cases)('shows with the switch on: %s', async (name) => {
  switchOn();
  expect(await openMenu(CASES[name])).toEqual(WITH_AIUR[name] ?? TODAY[name]);
});

it.each(cases)('shows the same as today when the package fails: %s', async (name) => {
  switchOn();
  aiur.broken = true;
  expect(await openMenu(CASES[name])).toEqual(TODAY[name]);
});

it.each([
  ['off', () => undefined],
  ['on', switchOn],
])(
  'takes the rows of a game away when it is refused, and everything when all are, with the switch %s',
  async (_, set) => {
    set();
    expect(await openMenu(CASES['two games with one ticket number'])).toEqual(same('Gate', 'Pier'));
    page = CASES['one game refused'];
    await wait(31_000);
    expect(shown()).toEqual(same('Gate', 'Sky'));
    page = 403;
    await wait(31_000);
    expect(shown()).toEqual(same());
  },
);

it('sends exactly the requests of today with the switch on', async () => {
  const requests = async () => {
    await openMenu(CASES['several questions on one ticket']);
    await wait(61_000);
    return asked.splice(0).sort();
  };
  const today = await requests();
  cleanup();
  act(closeThread);
  queryClient.clear();
  await wait(2_000);
  asked = [];
  switchOn();
  expect(await requests()).toEqual(today);
});

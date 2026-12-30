import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TicketDetailView } from './TicketDetail';
import { useShownTask } from './useShownTask';
import { useTaskDetail, useTaskRead } from './useTaskReads';
import { useTicketConversationData, type TicketConversationData } from './useTicketConversationData';

/*
 * The present view beside the one Aiur's package leads, on the same answers, for each case of #4798. Everything here is
 * made up, the ticket's opening and the access value included.
 */

const session = vi.hoisted(() => ({ user: 'owner' }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: session.user } } }) }));

type Answer = (url: URL) => Response | Promise<Response>;
/** One game's ticket 12 as the API has it. */
type Server = { detail: Answer; chat: Answer; lines: number; grant: string };
let games: Record<string, Server>;
let requests: string[];
let client: QueryClient;

const detail =
  (over: Partial<TicketDetailView> = {}): Answer =>
  () =>
    Response.json({
      issueUrl: 'https://github.com/owner/blobs/issues/12',
      version: 'v1',
      generation: '1',
      status: 'working',
      running: true,
      media: [],
      timeline: [],
      ...over,
    });
const refused: Answer = () => Response.json({ error: 'forbidden' }, { status: 403 });
const lost: Answer = () => {
  throw new TypeError('Failed to fetch');
};
/** The route's own paging: 60 lines, `limit` for more, and a cursor. */
const pages =
  (name: string): Answer =>
  ({ searchParams }) => {
    const { lines, grant } = games[name]!;
    const end = Number(searchParams.get('before') ?? lines + 1) - 1;
    const from = Math.max(1, end - Number(searchParams.get('limit') ?? 60) + 1);
    return Response.json({
      messages: Array.from({ length: end - from + 1 }, (_, index) => ({
        id: `${name}:${from + index}`,
        at: new Date(Date.UTC(2026, 11, 18, 10, 0, from + index)).toISOString(),
        text: `${name} ${from + index}`,
      })),
      older: from > 1 ? String(from) : undefined,
      workerUnavailable: false,
      access_generation: grant,
    });
  };
const server = (name: string, lines: number): Server => ({ detail: detail(), chat: pages(name), lines, grant: 'a' });
/** Answers the newest page as before, and an earlier one with `answer`. */
const earlier =
  (name: string, answer: Answer): Answer =>
  (url) =>
    (url.searchParams.has('before') ? answer : pages(name))(url);

beforeEach(() => {
  client = new QueryClient();
  games = { one: server('one', 3), two: server('two', 2) };
  requests = [];
  session.user = 'owner';
  vi.stubEnv('VITE_AIUR_TICKET_DETAILS', '1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), location.origin);
      const [, name, read] = /games\/(\w+)\/tickets\/12\/(detail|conversation)$/u.exec(url.pathname) ?? [];
      if (!name) return Response.json({});
      if (read === 'conversation') requests.push(url.search);
      return games[name]![read === 'detail' ? 'detail' : 'chat'](url);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));
const range = (name: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => `${name} ${from + index}`);

async function open() {
  const view = renderHook(
    ({ gameId }) => {
      const task = { gameId, ticket: '12', title: '' };
      const read = useTaskRead(task, 'owner');
      const present = { detail: useTaskDetail(read), data: useTicketConversationData(task, 'owner') };
      return { present, aiur: useShownTask(task, read, present.detail, present.data) };
    },
    {
      initialProps: { gameId: 'one' },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const now = () => view.result.current;
  const shown = ({ detail, data }: ReturnType<typeof now>['present']) => ({
    status: detail.data?.status,
    failed: detail.failed,
    lines: data.messages.map(({ text }) => text),
  });
  const task = {
    present: () => shown(now().present),
    aiur: () => shown(now().aiur),
    /** Whether the package leads: only its history has its own way to earlier lines. */
    led: () => now().aiur.data !== now().present.data,
    reload: () => now().aiur.data.reloadOlder,
    chat: (): TicketConversationData => now().aiur.data,
    async switchTo(gameId: string) {
      view.rerender({ gameId });
      await settle();
    },
    async poll() {
      await act(async () => void (await client.refetchQueries()));
      await settle();
    },
    startOlder: () => act(() => void now().aiur.data.history.loadOlder()),
    async loadOlder(which: 'present' | 'aiur') {
      await act(() => now()[which].data.history.loadOlder());
      await settle();
    },
  };
  await waitFor(() => expect(task.present().lines.length).toBeGreaterThan(0));
  await settle();
  return task;
}
const working = { status: 'working', failed: false };

it('same number in two games: neither shows anything of the first game in the second', async () => {
  const task = await open();
  expect(task.led()).toBe(true);
  for (const view of [task.present, task.aiur]) expect(view()).toEqual({ ...working, lines: range('one', 1, 3) });
  let send!: () => void;
  const gate = new Promise<void>((resolve) => (send = resolve));
  games.two!.chat = async (url) => gate.then(() => pages('two')(url));
  await task.switchTo('two');
  for (const view of [task.present, task.aiur]) expect(view()).toEqual({ ...working, lines: [] });
  send();
  await settle();
  for (const view of [task.present, task.aiur]) expect(view()).toEqual({ ...working, lines: range('two', 1, 2) });
  expect(task.led()).toBe(true);
});

it('late answer: an earlier page of the first game never reaches the second', async () => {
  games.one = server('one', 100);
  let send!: () => void;
  const gate = new Promise<void>((resolve) => (send = resolve));
  games.one.chat = earlier('one', async (url) => gate.then(() => pages('one')(url)));
  const task = await open();
  task.startOlder();
  await task.switchTo('two');
  send();
  await settle();
  for (const view of [task.present, task.aiur]) expect(view()).toEqual({ ...working, lines: range('two', 1, 2) });
});

it('long chat with many updates: whoever reads further up keeps every line in both', async () => {
  games.one = server('one', 500);
  const task = await open();
  for (let page = 0; page < 5; page += 1) for (const which of ['present', 'aiur'] as const) await task.loadOlder(which);
  for (const view of [task.present, task.aiur]) expect(view().lines).toEqual(range('one', 141, 500));
  for (let update = 1; update <= 20; update += 1) {
    games.one.lines += update === 10 ? 90 : 1;
    await task.poll();
    expect(task.led()).toBe(true);
    // After 90 new lines at once the read goes back in whole blocks, here one line too far, until the next.
    expect(task.aiur().lines).toEqual(range('one', update === 10 ? 140 : 141, games.one.lines));
  }
  expect(task.present().lines).toEqual(range('one', 141, games.one.lines));
  // Without a change the package asks for nothing.
  requests = [];
  await task.poll();
  expect(requests).toEqual(['']);
  await task.loadOlder('aiur');
  expect(task.aiur().lines).toEqual(range('one', 81, games.one.lines));
});

it('access taken away and given back: both hide everything at once, and start again from the newest page', async () => {
  games.one = server('one', 100);
  const task = await open();
  for (const which of ['present', 'aiur'] as const) await task.loadOlder(which);
  const { detail: answer, chat } = games.one;
  Object.assign(games.one, { detail: refused, chat: refused });
  await task.poll();
  for (const view of [task.present, task.aiur]) expect(view()).toEqual({ status: undefined, failed: true, lines: [] });
  Object.assign(games.one, { detail: lost, chat: lost });
  await task.poll();
  for (const view of [task.present, task.aiur]) expect(view().lines).toEqual([]);
  Object.assign(games.one, { detail: answer, chat, grant: 'b' });
  await task.poll();
  expect(task.led()).toBe(true);
  expect(task.aiur()).toEqual({ ...working, lines: range('one', 41, 100) });
  // The present view cannot tell the new access from the old one.
  expect(task.present()).toEqual({ ...working, lines: range('one', 1, 100) });
});

it('access that changed unseen between two reads: only the package lets go of the older lines', async () => {
  games.one = server('one', 100);
  const task = await open();
  for (const which of ['present', 'aiur'] as const) await task.loadOlder(which);
  games.one.grant = 'b';
  await task.poll();
  expect(task.aiur().lines).toEqual(range('one', 41, 100));
  expect(task.present().lines).toEqual(range('one', 1, 100));
});

it('refused earlier page: the package hides task, lines and message bar at once, until access is back', async () => {
  games.one = server('one', 100);
  games.one.chat = earlier('one', refused);
  const task = await open();
  await task.loadOlder('aiur');
  expect(task.aiur()).toEqual({ status: undefined, failed: true, lines: [] });
  expect(task.chat()).toMatchObject({ chat: undefined, composer: undefined, canReadReviews: false });
  await task.poll();
  expect(task.aiur()).toEqual({ ...working, lines: range('one', 41, 100) });
});

it('an answer that arrives after the refusal brings nothing back', async () => {
  games.one = server('one', 100);
  let send!: () => void;
  const gate = new Promise<void>((resolve) => (send = resolve));
  games.one.chat = earlier('one', async (url) => gate.then(() => pages('one')(url)));
  const task = await open();
  task.startOlder();
  Object.assign(games.one, { detail: refused, chat: refused });
  await task.poll();
  send();
  await settle();
  for (const view of [task.present, task.aiur]) expect(view().lines).toEqual([]);
});

it('another person: the package starts again and shows nothing of the one before', async () => {
  const task = await open();
  Object.assign(games.one!, { detail: refused, chat: refused });
  session.user = 'other';
  await task.switchTo('one');
  for (const view of [task.present, task.aiur]) expect(view()).toMatchObject({ status: undefined, lines: [] });
});

it('disconnect and return: both keep what they had, say so, and take the newer answer', async () => {
  const task = await open();
  const { detail: answer, chat } = games.one!;
  Object.assign(games.one!, { detail: lost, chat: lost });
  await task.poll();
  const kept = { status: 'working', failed: true, lines: range('one', 1, 3) };
  for (const view of [task.present, task.aiur]) expect(view()).toEqual(kept);
  Object.assign(games.one!, { detail: answer, chat, lines: 4 });
  await task.poll();
  for (const view of [task.present, task.aiur]) expect(view()).toEqual({ ...working, lines: range('one', 1, 4) });
});

it('gap: only the package says so, asks once more by hand and never by itself', async () => {
  games.one = server('one', 100);
  games.one.chat = earlier('one', lost);
  const task = await open();
  expect(task.reload()).toBeUndefined();
  await task.loadOlder('aiur');
  expect(task.aiur().lines).toEqual(range('one', 41, 100));
  expect(task.chat().history.hasOlder).toBe(false);
  requests = [];
  await task.poll();
  expect(requests).toEqual(['']);
  games.one.chat = pages('one');
  await act(async () => task.reload()!());
  await settle();
  expect(task.aiur().lines).toEqual(range('one', 1, 100));
  expect(task.reload()).toBeUndefined();
});

it('the reader’s oldest line is taken back: only the package lets go of it, and marks the gap', async () => {
  games.one = server('one', 100);
  const task = await open();
  for (const which of ['present', 'aiur'] as const) await task.loadOlder(which);
  expect(task.aiur().lines).toEqual(range('one', 1, 100));
  games.one.lines = 101;
  games.one.chat = async (url) => {
    const page = await (await pages('one')(url)).json();
    return Response.json({ ...page, messages: page.messages.filter(({ id }: { id: string }) => id !== 'one:1') });
  };
  await task.poll();
  expect(task.present().lines).toEqual(range('one', 1, 101));
  expect(task.aiur().lines).toEqual(range('one', 42, 101));
  expect(task.chat().history.hasOlder).toBe(false);
  await act(async () => task.reload()!());
  await settle();
  expect(task.aiur().lines).toEqual(range('one', 2, 101));
});

it('while the newest lines cannot be read, asking for earlier ones waits instead of spinning', async () => {
  games.one = server('one', 200);
  const task = await open();
  await task.loadOlder('aiur');
  // The newest page answers, but reading back to the reader's line does not.
  games.one.lines = 201;
  games.one.chat = earlier('one', lost);
  await task.poll();
  requests = [];
  const before = task.chat();
  await task.loadOlder('aiur');
  expect(requests).toEqual([]);
  expect(task.chat()).toBe(before);
  expect(task.aiur().lines).toEqual(range('one', 81, 200));
  games.one.chat = pages('one');
  await task.poll();
  await settle();
  expect(task.aiur().lines).toEqual(range('one', 21, 201));
});

it('reopened ticket: the present view goes on as one task, the package starts a new opening', async () => {
  games.one = server('one', 100);
  games.one.detail = detail({ status: 'done', running: false });
  const task = await open();
  for (const which of ['present', 'aiur'] as const) await task.loadOlder(which);
  games.one.detail = detail({ generation: '2' });
  await task.poll();
  expect(task.present()).toEqual({ ...working, lines: range('one', 1, 100) });
  expect(task.aiur()).toEqual({ ...working, lines: range('one', 41, 100) });
});

it('switched off again: the present view, untouched', async () => {
  const task = await open();
  expect(task.led()).toBe(true);
  vi.stubEnv('VITE_AIUR_TICKET_DETAILS', '');
  await task.switchTo('one');
  expect(task.led()).toBe(false);
  expect(task.aiur()).toEqual(task.present());
});

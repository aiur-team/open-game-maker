import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TicketDetailView } from './TicketDetail';
import { loadTicketDetails } from './ticket-details-package';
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

/** Lets every answer that is not held back arrive. Counted in turns, not in time: a busy machine needs the same number. */
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setTimeout(resolve));
  });
const range = (name: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => `${name} ${from + index}`);

async function open() {
  await loadTicketDetails();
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
    data: (which: 'present' | 'aiur'): TicketConversationData => now()[which].data,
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
    // After 90 new lines at once the read goes back in whole blocks, here one line too far. That line stays too.
    expect(task.aiur().lines).toEqual(range('one', update < 10 ? 141 : 140, games.one.lines));
  }
  expect(task.present().lines).toEqual(range('one', 141, games.one.lines));
  // Without a change the package asks for nothing.
  requests = [];
  await task.poll();
  expect(requests).toEqual(['']);
  await task.loadOlder('aiur');
  expect(task.aiur().lines).toEqual(range('one', 80, games.one.lines));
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

it('a new line before any paging: both keep the oldest line on screen, also after paging back (#5092)', async () => {
  games.one = server('one', 240);
  const task = await open();
  expect(task.led()).toBe(true);
  for (const view of [task.present, task.aiur]) expect(view().lines).toEqual(range('one', 181, 240));
  games.one.lines = 241;
  await task.poll();
  for (const view of [task.present, task.aiur]) expect(view().lines).toEqual(range('one', 181, 241));
  for (const which of ['present', 'aiur'] as const) await task.loadOlder(which);
  for (const view of [task.present, task.aiur]) expect(view().lines).toEqual(range('one', 121, 241));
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

/** The lines `from` to `to`, some of them changed, as a page of its own. */
const page = (from: number, to: number, change: Record<number, object> = {}, older?: string) => ({
  messages: Array.from({ length: to - from + 1 }, (_, index) => ({
    id: `one:${from + index}`,
    at: new Date(Date.UTC(2026, 11, 18, 10, 0, from + index)).toISOString(),
    text: `one ${from + index}`,
    ...change[from + index],
  })),
  older,
  workerUnavailable: false,
  access_generation: 'a',
});
const linked = {
  images: [{ name: 'Door', id: 'sha256:door' }],
  decision: { id: 'door-colour' },
  review: { decisionId: 'door-colour', version: 1 },
};
/** The ids of the lines that show a picture or a decision. */
const linkedIn = ({ messages }: TicketConversationData) =>
  messages.flatMap((message) => (message.images || message.decision || message.review ? [message.id] : []));

it.each<[string, object]>([
  // The route names no attempt, so another attempt's line shows by what it says or when.
  ['the same id from another attempt', { at: '2026-12-17T09:00:00.000Z', text: 'one 41' }],
  ['a visible line with other words', { text: 'Something else' }],
])('an earlier page with %s: only the package refuses it and marks the gap', async (_what, other) => {
  games.one = server('one', 100);
  games.one.chat = ({ searchParams }) =>
    Response.json(searchParams.has('before') ? page(30, 41, { 41: other }) : page(41, 100, { 50: linked }, 'b'));
  const task = await open();
  expect(linkedIn(task.chat())).toEqual(['one:50']);
  for (const which of ['present', 'aiur'] as const) await task.loadOlder(which);
  // The present view lets the page's words take the place of those on screen.
  expect(task.data('present').messages.find(({ id }) => id === 'one:41')).toMatchObject(other);
  expect(linkedIn(task.data('present'))).toEqual(['one:50']);
  expect(task.aiur().lines).toEqual(range('one', 41, 100));
  expect(task.reload()).toBeDefined();
  expect(linkedIn(task.chat())).toEqual([]);
  // A page that fits resolves it.
  games.one.chat = ({ searchParams }) =>
    Response.json(searchParams.has('before') ? page(30, 40) : page(41, 100, { 50: linked }, 'b'));
  await act(async () => task.reload()!());
  await settle();
  expect(task.aiur().lines).toEqual(range('one', 30, 100));
  expect(linkedIn(task.chat())).toEqual(['one:50']);
  expect(task.reload()).toBeUndefined();
});

it('a visible id that repeats: the package keeps both texts with a gap, and no picture or decision', async () => {
  const good = page(1, 3, { 2: linked });
  const twice = { ...good, messages: [...good.messages, { ...good.messages[1]!, text: 'one 2 again' }] };
  games.one!.chat = () => Response.json(twice);
  const task = await open();
  expect(task.led()).toBe(true);
  expect(task.present().lines).toEqual(['one 1', 'one 2 again', 'one 3']);
  expect(linkedIn(task.data('present'))).toEqual(['one:2']);
  expect(task.aiur().lines).toEqual(['one 1', 'one 2', 'one 3', 'one 2 again']);
  expect(linkedIn(task.chat())).toEqual([]);
  // One id on screen names one line.
  expect(task.chat().messages.map(({ id }) => id)).toEqual(['one:1', 'one:2', 'one:3', undefined]);
  // There is no earlier page here, and still a way to read again.
  games.one!.chat = () => Response.json(good);
  await act(async () => task.reload()!());
  await settle();
  expect(task.aiur().lines).toEqual(range('one', 1, 3));
  expect(linkedIn(task.chat())).toEqual(['one:2']);
  expect(task.reload()).toBeUndefined();
});

it('an earlier page that repeats a visible line exactly: both take it in, and show the line once', async () => {
  games.one = server('one', 100);
  games.one.chat = ({ searchParams }) => {
    const { lines } = games.one!;
    return Response.json(searchParams.has('before') ? page(30, 42) : page(41, lines, { 50: linked }, 'b'));
  };
  const task = await open();
  for (const which of ['present', 'aiur'] as const) await task.loadOlder(which);
  for (const view of [task.present, task.aiur]) expect(view().lines).toEqual(range('one', 30, 100));
  expect(linkedIn(task.chat())).toEqual(['one:50']);
  expect(task.reload()).toBeUndefined();
  // The same when a new line makes it read back to the reader's place.
  games.one.lines = 101;
  await task.poll();
  for (const view of [task.present, task.aiur]) expect(view().lines).toEqual(range('one', 30, 101));
  expect(task.reload()).toBeUndefined();
});

it('access withdrawn: both take pictures and decisions with the lines, and a late page brings none back', async () => {
  games.one = server('one', 100);
  let send!: () => void;
  const gate = new Promise<void>((resolve) => (send = resolve));
  games.one.chat = async ({ searchParams }) => {
    if (searchParams.has('before')) await gate;
    return Response.json(
      searchParams.has('before') ? page(30, 40, { 35: linked }) : page(41, 100, { 50: linked }, 'b'),
    );
  };
  const task = await open();
  expect(linkedIn(task.chat())).toEqual(['one:50']);
  task.startOlder();
  Object.assign(games.one, { detail: refused, chat: refused });
  await task.poll();
  const nothing = { messages: [], chat: undefined };
  for (const which of ['present', 'aiur'] as const) expect(task.data(which)).toMatchObject(nothing);
  send();
  await settle();
  for (const which of ['present', 'aiur'] as const) expect(task.data(which)).toMatchObject(nothing);
});

it('lost connection: the package keeps the words alone until everything shown is read again', async () => {
  games.one = server('one', 100);
  let picture: Record<number, object> = { 35: linked, 50: linked };
  const answer: Answer = ({ searchParams }) =>
    Response.json(searchParams.has('before') ? page(30, 40, picture) : page(41, 100, picture, 'b'));
  games.one.chat = answer;
  const task = await open();
  for (const which of ['present', 'aiur'] as const) await task.loadOlder(which);
  expect(linkedIn(task.chat())).toEqual(['one:35', 'one:50']);
  games.one.chat = lost;
  await task.poll();
  expect(task.chat().failed).toBe(true);
  expect(task.aiur().lines).toEqual(range('one', 30, 100));
  expect(linkedIn(task.data('present'))).toEqual(['one:35', 'one:50']);
  expect(linkedIn(task.chat())).toEqual([]);
  // The newest page is back and unchanged, but the older one is still on its way.
  picture = { 50: linked };
  let send!: () => void;
  const gate = new Promise<void>((resolve) => (send = resolve));
  games.one.chat = async (url) => {
    if (url.searchParams.has('before')) await gate;
    return answer(url);
  };
  await task.poll();
  expect(task.chat().failed).toBe(false);
  expect(task.aiur().lines).toEqual(range('one', 30, 100));
  expect(linkedIn(task.chat())).toEqual([]);
  send();
  await settle();
  // The picture taken back meanwhile is gone here, and stays in the present view.
  expect(linkedIn(task.chat())).toEqual(['one:50']);
  expect(linkedIn(task.data('present'))).toEqual(['one:35', 'one:50']);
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

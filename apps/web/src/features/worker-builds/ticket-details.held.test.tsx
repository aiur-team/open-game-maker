import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadTicketDetails, type StartController } from './ticket-details-package';
import { useShownTask } from './useShownTask';
import { useTaskDetail, useTaskRead } from './useTaskReads';
import { useTicketConversationData } from './useTicketConversationData';

/*
 * Earlier lines asked for before it is known which view leads the conversation (#4798): each page is read once, by the
 * view that does. The answers are made up.
 */

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

/** An answer that waits until the test sends it. */
function late<T>() {
  let send!: (value: T) => void;
  let fail!: (error: Error) => void;
  const answer = new Promise<T>((resolve, reject) => ((send = resolve), (fail = reject)));
  return { answer, send, fail };
}
let detail: ReturnType<typeof late<Response>>;
/** The earlier pages that were read, by game. */
let pages: string[];
let grant: string | undefined;
/** A line that the server no longer returns. */
let gone: string | undefined;
/** The newest line there is. */
let newest: number;

const known = () =>
  Response.json({
    issueUrl: 'https://github.com/owner/blobs/issues/12',
    generation: '1',
    title: 'Fix doors',
    status: 'working',
    running: true,
    media: [],
    timeline: [],
  });
const lines = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => ({
    id: `l${from + index}`,
    at: new Date(Date.UTC(2026, 11, 18, 10, 0, from + index)).toISOString(),
    text: `Line ${from + index}`,
  }));

beforeEach(() => {
  detail = late();
  pages = [];
  grant = 'a';
  gone = undefined;
  newest = 100;
  vi.stubEnv('VITE_AIUR_TICKET_DETAILS', '1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), location.origin);
      if (url.pathname.endsWith('/detail')) return (await detail.answer).clone();
      if (!url.pathname.endsWith('/conversation')) return Response.json({});
      const before = url.searchParams.get('before');
      if (before) pages.push(`${/games\/(\w+)/u.exec(url.pathname)![1]} ${before}`);
      const all = lines(1, newest).filter(({ id }) => id !== gone);
      const end = before ? all.findIndex(({ id }) => id === before) : all.length;
      const start = Math.max(0, end - Number(url.searchParams.get('limit') ?? 60));
      return Response.json({
        messages: all.slice(start, end),
        older: start > 0 ? all[start]!.id : undefined,
        workerUnavailable: false,
        access_generation: grant,
      });
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));

async function open(load: () => Promise<StartController> = loadTicketDetails, creator = 'owner') {
  await loadTicketDetails();
  const client = new QueryClient();
  const view = renderHook(
    ({ gameId }) => {
      const task = { gameId, ticket: '12', title: '' };
      const read = useTaskRead(task, creator || undefined);
      const data = useTicketConversationData(task, creator || undefined);
      const shown = useShownTask(task, read, useTaskDetail(read), data, load);
      return { data: shown.data, led: shown.data !== data && shown.data.messages !== data.messages };
    },
    {
      initialProps: { gameId: 'one' },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const task = {
    led: () => view.result.current.led,
    history: () => view.result.current.data.history,
    offersReload: () => view.result.current.data.reloadOlder !== undefined,
    reload: async () => {
      await act(async () => view.result.current.data.reloadOlder?.());
      await settle();
    },
    count: () => view.result.current.data.messages.length,
    shows: (id: string) => view.result.current.data.messages.some((message) => message.id === id),
    poll: async () => {
      await act(() => client.refetchQueries());
      await settle();
    },
    askOlder: async () => {
      await act(() => view.result.current.data.history.loadOlder());
      await settle();
    },
    switchTo: async (gameId: string) => {
      view.rerender({ gameId });
      await settle();
    },
  };
  await waitFor(() => expect(task.count()).toBe(60));
  await settle();
  return task;
}

it('waits for the details, and then reads the earlier page once', async () => {
  const task = await open();
  await task.askOlder();
  await task.askOlder();
  expect(pages).toEqual([]);
  // The reader sees that the request was heard.
  expect(task.history().loadingOlder).toBe(true);
  detail.send(known());
  await waitFor(() => expect(task.count()).toBe(100));
  await settle();
  expect(task.led()).toBe(true);
  expect(pages).toEqual(['one l41']);
  expect(task.history()).toMatchObject({ hasOlder: false, loadingOlder: false });
});

it.each<[string, () => void]>([
  ['the connection is lost', () => detail.fail(new TypeError('Failed to fetch'))],
  ['the server fails', () => detail.send(Response.json({}, { status: 500 }))],
  ['they name no opening', () => detail.send(Response.json({ title: 'Fix doors', media: [], timeline: [] }))],
])('still loads the earlier lines, once, when %s for the details', async (_what, answer) => {
  const task = await open();
  await task.askOlder();
  expect(pages).toEqual([]);
  answer();
  await waitFor(() => expect(task.count()).toBe(100));
  await settle();
  expect(task.led()).toBe(false);
  expect(pages).toEqual(['one l41']);
});

it.each([true, false])('waits for the package too, and reads the page once (it loads: %s)', async (loads) => {
  const loading = late<StartController>();
  detail.send(known());
  const load = () => loading.answer;
  const task = await open(load);
  await task.askOlder();
  expect(pages).toEqual([]);
  if (loads) loading.send(await loadTicketDetails());
  else loading.fail(new TypeError('Failed to fetch dynamically imported module'));
  await waitFor(() => expect(task.count()).toBe(100));
  await settle();
  expect(task.led()).toBe(loads);
  expect(pages).toEqual(['one l41']);
});

it('drops the request when another task opens', async () => {
  const task = await open();
  await task.askOlder();
  await task.switchTo('two');
  detail.send(known());
  await settle();
  expect(task.count()).toBe(60);
  expect(pages).toEqual([]);
});

it.each<[string, () => void, string]>([
  ['the switch is off', () => vi.stubEnv('VITE_AIUR_TICKET_DETAILS', ''), 'owner'],
  ['the conversation has no access value', () => (grant = undefined), 'owner'],
  ['the details are never read', () => undefined, ''],
])('waits for nothing when %s', async (_what, arrange, creator) => {
  arrange();
  const task = await open(loadTicketDetails, creator);
  await task.askOlder();
  expect(pages).toEqual(['one l41']);
  expect(task.count()).toBe(100);
});

it('does not load the package while the switch is off', async () => {
  vi.stubEnv('VITE_AIUR_TICKET_DETAILS', '');
  const load = vi.fn(loadTicketDetails);
  await open(load);
  expect(load).not.toHaveBeenCalled();
});

it('lets go of an older line that was taken back, within a minute, while nothing new comes (#5144)', async () => {
  detail.send(known());
  const task = await open();
  await task.askOlder();
  expect(task.count()).toBe(100);
  pages = [];
  gone = 'l20';
  // The newest page is the same, and one read of it is all that a poll costs.
  await task.poll();
  expect(pages).toEqual([]);
  expect(task.shows('l20')).toBe(true);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
  await task.poll();
  expect(task.shows('l20')).toBe(false);
  expect(task.count()).toBe(99);
  expect(pages).toEqual(['one l41']);
  await task.poll();
  expect(pages).toEqual(['one l41']);
});

it.each([
  ['at once while the newest page still has it', 101, 0],
  ['with the first Reload', 130, 1],
  ['with the second, as each brings one page', 170, 2],
])(
  'shows the valid line after a taken-back one that was the oldest on screen, %s (#5144)',
  async (_when, last, reloads) => {
    detail.send(known());
    const task = await open();
    await waitFor(() => expect(task.led()).toBe(true));
    /* The screen begins with line 41. It is taken back, and nothing of what follows says what came before 42. */
    gone = 'l41';
    newest = last;
    await task.poll();
    for (let pressed = 0; pressed < reloads; pressed += 1) {
      expect(task.shows('l42')).toBe(false);
      expect(task.offersReload()).toBe(true);
      await task.reload();
    }
    expect(task.shows('l42')).toBe(true);
    await task.reload();
    expect(task.shows('l42')).toBe(true);
    expect(task.shows('l41')).toBe(false);
  },
);

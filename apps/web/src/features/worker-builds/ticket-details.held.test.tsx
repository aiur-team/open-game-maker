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
  vi.stubEnv('VITE_AIUR_TICKET_DETAILS', '1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), location.origin);
      if (url.pathname.endsWith('/detail')) return (await detail.answer).clone();
      if (!url.pathname.endsWith('/conversation')) return Response.json({});
      const before = url.searchParams.get('before');
      if (before) pages.push(`${/games\/(\w+)/u.exec(url.pathname)![1]} ${before}`);
      return Response.json({
        messages: before ? lines(1, 40) : lines(41, 100),
        older: before ? undefined : 'l41',
        workerUnavailable: false,
        access_generation: grant,
      });
    }),
  );
});
afterEach(() => {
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
    count: () => view.result.current.data.messages.length,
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

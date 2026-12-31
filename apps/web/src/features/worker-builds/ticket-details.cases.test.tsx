import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { taskPercent, taskStatus } from './task-overview';
import type { TicketDetailView } from './TicketDetail';
import { useTaskDetail, useTaskRead } from './useTaskReads';
import { useShownTask } from './useShownTask';
import { useTicketConversationData } from './useTicketConversationData';
import { useTicketHistory, type TicketConversationPage } from './useTicketHistory';

/* What the present view does in the cases of #4798, on record before Aiur's ticket details stand beside it. */

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

type Answer = () => Response | Promise<Response>;
let answers: Record<string, Answer>;
let client: QueryClient;
/** Which opening the API says the ticket is at. It says nothing today. */
let generation: string | undefined;
beforeEach(() => {
  client = new QueryClient();
  answers = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url).replace('/api/v1/games/', '');
      return path.endsWith('/conversation')
        ? Response.json({ messages: [], workerUnavailable: false, access_generation: 'a' })
        : answers[path]!();
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const start = vi.fn(() => {
  throw new Error('broken');
});
const broken = async () => start;
const unloadable = async () => {
  throw new TypeError('Failed to fetch dynamically imported module');
};
let load: Parameters<typeof useShownTask>[4];
const issueUrl = 'https://github.com/owner/blobs/issues/12';
const detail = (over: Partial<TicketDetailView>) =>
  Response.json({
    generation,
    issueUrl,
    title: 'Fix doors',
    status: 'working',
    running: true,
    media: [],
    timeline: [],
    ...over,
  });
const refused = () => Response.json({ error: 'forbidden' }, { status: 403 });
const dropped = () => {
  throw new TypeError('Failed to fetch');
};
/** An answer that waits until the test sends it. */
function late() {
  let send!: (response: Response) => void;
  const answer = new Promise<Response>((resolve) => (send = resolve));
  return { answer: () => answer, send };
}
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve))));

function open(gameId: string) {
  const useShown = ({ gameId }: { gameId: string }) => {
    const task = { gameId, ticket: '12', title: '' };
    const read = useTaskRead(task, 'owner');
    return useShownTask(task, read, useTaskDetail(read), useTicketConversationData(task, 'owner'), load).detail;
  };
  const view = renderHook(useShown, {
    initialProps: { gameId },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return {
    shown: () => ({ title: view.result.current.data?.title, failed: view.result.current.failed }),
    data: () => view.result.current.data,
    switchTo: (next: string) => view.rerender({ gameId: next }),
    async poll() {
      await act(async () => void (await client.refetchQueries({ queryKey: ['task-detail'] })));
      await settle();
    },
  };
}

describe.each<[string, string, string | undefined, typeof load]>([
  ['off', '', '1', undefined],
  ['on without a generation', '1', undefined, undefined],
  ['on with a failing package', '1', '1', broken],
  ['on with a package that does not load', '1', '1', unloadable],
])('the present view, switch %s', (_state, value, known, loads) => {
  beforeEach(() => {
    load = loads;
    vi.stubEnv('VITE_AIUR_TICKET_DETAILS', value);
    generation = known;
  });

  it('shows nothing of one game under the same ticket number of another', async () => {
    const second = late();
    answers['one/tickets/12/detail'] = () => detail({ title: 'Doors of one' });
    answers['two/tickets/12/detail'] = second.answer;
    const task = open('one');
    await waitFor(() => expect(task.shown().title).toBe('Doors of one'));
    task.switchTo('two');
    expect(task.shown()).toEqual({ title: undefined, failed: false });
    second.send(detail({ title: 'Doors of two' }));
    await waitFor(() => expect(task.shown().title).toBe('Doors of two'));
  });

  it('drops an answer that arrives after switching', async () => {
    const first = late();
    answers['one/tickets/12/detail'] = first.answer;
    answers['two/tickets/12/detail'] = () => detail({ title: 'Doors of two' });
    const task = open('one');
    task.switchTo('two');
    await waitFor(() => expect(task.shown().title).toBe('Doors of two'));
    first.send(detail({ title: 'Doors of one' }));
    await settle();
    expect(task.shown()).toEqual({ title: 'Doors of two', failed: false });
  });

  it('hides the task when access is taken away while it is open', async () => {
    answers['one/tickets/12/detail'] = () => detail({});
    const task = open('one');
    await waitFor(() => expect(task.shown().title).toBe('Fix doors'));
    answers['one/tickets/12/detail'] = refused;
    await task.poll();
    expect(task.shown()).toEqual({ title: undefined, failed: true });
  });

  it('keeps the task through a lost connection and shows the newer answer on return', async () => {
    answers['one/tickets/12/detail'] = () => detail({});
    const task = open('one');
    await waitFor(() => expect(task.shown().title).toBe('Fix doors'));
    answers['one/tickets/12/detail'] = dropped;
    await task.poll();
    expect(task.shown()).toEqual({ title: 'Fix doors', failed: true });
    answers['one/tickets/12/detail'] = () => detail({ title: 'Fix every door' });
    await task.poll();
    expect(task.shown()).toEqual({ title: 'Fix every door', failed: false });
  });

  // The answer carries no generation, so the present view cannot tell the second run from the first.
  it('shows a reopened ticket as the same task, with the history of both runs together', async () => {
    const closed = { at: '2026-12-01T10:00:00Z', kind: 'closed', label: 'Closed', quote: null };
    const started = { at: '2026-12-02T10:00:00Z', kind: 'round_started', label: null, quote: null };
    answers['one/tickets/12/detail'] = () => detail({ status: 'done', running: false, timeline: [closed] });
    const task = open('one');
    await waitFor(() => expect(taskStatus(task.data()!.status).label).toBe('Done'));
    expect(taskPercent({ detail: task.data() })).toBe(100);
    answers['one/tickets/12/detail'] = () => detail({ timeline: [closed, started] });
    await task.poll();
    expect(taskStatus(task.data()!.status).label).toBe('Working');
    expect(taskPercent({ detail: task.data() })).toBe(0);
    expect(task.data()!.timeline).toEqual([closed, started]);
  });
});

const page = (n: number, older?: string): TicketConversationPage => ({
  messages: [{ id: `log:${n}`, at: `2026-12-18T10:0${n}:00.000Z`, text: `Line ${n}` }],
  older,
  workerUnavailable: false,
});
function openHistory(gameId: string, latest: TicketConversationPage) {
  const at = (gameId: string) => `/games/${gameId}/tickets/12/conversation`;
  const view = renderHook(({ path, latest }) => useTicketHistory(path, latest), {
    initialProps: { path: at(gameId), latest },
  });
  return {
    lines: () => view.result.current.messages.map(({ text }) => text),
    hasOlder: () => view.result.current.hasOlder,
    loadOlder: () => act(() => view.result.current.loadOlder()),
    switchTo: (next: string, first: TicketConversationPage) => view.rerender({ path: at(next), latest: first }),
    start: () => view.result.current.loadOlder(),
  };
}

it('pages through a long history to its start', async () => {
  answers['one/tickets/12/conversation?before=b'] = () => Response.json(page(2, 'a'));
  answers['one/tickets/12/conversation?before=a'] = () => Response.json(page(1));
  const history = openHistory('one', page(3, 'b'));
  await history.loadOlder();
  expect([history.lines(), history.hasOlder()]).toEqual([['Line 2', 'Line 3'], true]);
  await history.loadOlder();
  expect([history.lines(), history.hasOlder()]).toEqual([['Line 1', 'Line 2', 'Line 3'], false]);
});

it('drops an earlier page that arrives after switching', async () => {
  const older = late();
  answers['one/tickets/12/conversation?before=b'] = older.answer;
  const history = openHistory('one', page(3, 'b'));
  let reading!: Promise<void>;
  act(() => void (reading = history.start()));
  history.switchTo('two', page(7));
  older.send(Response.json(page(2, 'a')));
  await act(() => reading);
  expect([history.lines(), history.hasOlder()]).toEqual([['Line 7'], false]);
});

it('really asks the package in the third state, and only there', async () => {
  answers['one/tickets/12/detail'] = () => detail({});
  for (const [value, known, calls] of [
    ['', '1', false],
    ['1', undefined, false],
    ['1', '1', true],
  ] as const) {
    vi.stubEnv('VITE_AIUR_TICKET_DETAILS', value);
    generation = known;
    load = broken;
    start.mockClear();
    client = new QueryClient();
    const task = open('one');
    await waitFor(() => expect(task.shown().title).toBe('Fix doors'));
    await settle();
    expect(start.mock.calls.length > 0).toBe(calls);
  }
});

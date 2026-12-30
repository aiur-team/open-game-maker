import { TicketDetailController } from '@aiur/ticket-details/controller';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../../lib/api/client';
import { CONVERSATION, ticketDetailReader, ticketKey } from './ticket-details-adapter';
import type { TicketDetailView } from './TicketDetail';
import { useTaskDetail, useTaskRead } from './useTaskReads';
import { useTicketConversationData } from './useTicketConversationData';
import type { TicketConversationPage } from './useTicketHistory';

/*
 * The present view and Aiur's package on the same answers, for each case of #4798. Fixtures only: the generation is
 * made up here, because no API answer has one, so the app itself cannot open the package yet.
 */

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

type Answer = () => Response | Promise<Response>;
let answers: Record<string, Answer>;
let client: QueryClient;
beforeEach(() => {
  client = new QueryClient();
  answers = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const [, name] = /games\/(\w+)\/tickets\/12\/(?:detail|conversation.*)$/u.exec(String(url)) ?? [];
      return name
        ? answers[String(url).replace('/api/v1/games/', '').replace('/tickets/12', '')]!()
        : Response.json({});
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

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
const page =
  (numbers: number[], older?: string): Answer =>
  () =>
    Response.json({
      messages: numbers.map((n) => ({ id: `log:${n}`, at: `2026-12-18T10:0${n}:00.000Z`, text: `Line ${n}` })),
      older,
      workerUnavailable: false,
    });
const refused: Answer = () => Response.json({ error: 'forbidden' }, { status: 403 });
const lost: Answer = () => {
  throw new TypeError('Failed to fetch');
};
function late() {
  let send!: (answer: Answer) => void;
  const answer = new Promise<Response>((resolve) => (send = (next) => resolve(next() as Response)));
  return { answer: () => answer, send };
}
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)));

/** Opens ticket 12 of a game in both. The host's part for the package is small: open, close, and one read per poll. */
async function open(first: string) {
  let gameId = first;
  let revision = 0;
  const view = renderHook(
    ({ gameId }) => {
      const task = { gameId, ticket: '12', title: '' };
      return { task: useTaskDetail(useTaskRead(task, 'owner')), chat: useTicketConversationData(task, 'owner') };
    },
    {
      initialProps: { gameId },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const now = () => view.result.current;
  const held = () => ({ task: { gameId, ticket: '12' }, detail: now().task, page: now().chat.chat, revision });
  const controller = new TicketDetailController(
    ticketDetailReader(held, (cursor, signal) =>
      api<TicketConversationPage>(`/games/${gameId}/tickets/12/conversation?before=${cursor}`, { signal }),
    ),
  );
  let opened: string | undefined;
  /** The host tells the package that what it holds changed. */
  async function follow() {
    const key = ticketKey({ gameId, ticket: '12' }, now().task.data);
    revision += 1;
    if (key && JSON.stringify(key) !== opened) {
      opened = JSON.stringify(key);
      controller.open(key);
    } else controller.reconnect();
    await settle();
  }
  await settle();
  await follow();
  return {
    present: () => {
      const { task, chat } = now();
      return { status: task.data?.status, failed: task.failed, lines: chat.messages.map(({ text }) => text) };
    },
    aiur: () => {
      const { status, history, key } = controller.state;
      const lifecycle = controller.detail(Date.now())?.lifecycle;
      return {
        status,
        project: key?.project,
        state: lifecycle?.status === 'current' ? lifecycle.value.state : undefined,
        lines: history[CONVERSATION]?.entries.map(({ text }) => text) ?? [],
        gap: history[CONVERSATION]?.gap ?? false,
      };
    },
    follow,
    async switchTo(next: string) {
      gameId = next;
      opened = undefined;
      controller.close();
      view.rerender({ gameId });
      await settle();
    },
    async poll() {
      await act(async () => void (await client.refetchQueries()));
      await settle();
      await follow();
    },
    /** Whether the package took the page. It settles on its own, so a test can switch meanwhile. */
    startOlder() {
      let reading!: Promise<unknown[]>;
      act(() => {
        reading = Promise.all([now().chat.history.loadOlder(), controller.loadEarlier(CONVERSATION)]);
      });
      return reading.then(([, added]) => added);
    },
    async loadOlder() {
      const added = await this.startOlder();
      await settle();
      return added;
    },
  };
}
const shown = { status: 'working', failed: false };
const ready = { status: 'ready', state: 'Active', gap: false };

it('same number in two games: neither shows anything of the first game in the second', async () => {
  answers = { 'one/detail': detail(), 'one/conversation': page([3]) };
  const task = await open('one');
  expect(task.present()).toEqual({ ...shown, lines: ['Line 3'] });
  expect(task.aiur()).toEqual({ ...ready, project: 'one', lines: ['Line 3'] });
  const [second, chat] = [late(), late()];
  answers = { 'two/detail': second.answer, 'two/conversation': chat.answer };
  await task.switchTo('two');
  expect(task.present()).toEqual({ status: undefined, failed: false, lines: [] });
  expect(task.aiur()).toEqual({ status: 'closed', project: undefined, state: undefined, lines: [], gap: false });
  second.send(detail({ status: 'done', running: false }));
  chat.send(page([7]));
  await waitFor(() => expect(task.present().lines).toEqual(['Line 7']));
  await task.follow();
  expect(task.present()).toEqual({ status: 'done', failed: false, lines: ['Line 7'] });
  expect(task.aiur()).toEqual({ ...ready, project: 'two', state: 'Done', lines: ['Line 7'] });
});

it('late answer: both drop an earlier page of the first game', async () => {
  const older = late();
  answers = { 'one/detail': detail(), 'one/conversation': page([3], 'b'), 'one/conversation?before=b': older.answer };
  answers = { ...answers, 'two/detail': detail(), 'two/conversation': page([7], 'c') };
  const task = await open('one');
  const reading = task.startOlder();
  await task.switchTo('two');
  await task.follow();
  older.send(page([2]));
  expect(await reading).toBe(false);
  await settle();
  expect(task.present()).toEqual({ ...shown, lines: ['Line 7'] });
  expect(task.aiur()).toEqual({ ...ready, project: 'two', lines: ['Line 7'] });
});

it('access taken away: both hide the task and its lines, and a lost connection brings nothing back', async () => {
  answers = { 'one/detail': detail(), 'one/conversation': page([3]) };
  const task = await open('one');
  const hidden = { status: undefined, failed: true, lines: [] };
  const denied = { status: 'denied', project: 'one', state: undefined, lines: [], gap: false };
  for (const answer of [refused, lost]) {
    answers = { 'one/detail': answer, 'one/conversation': answer };
    await task.poll();
    expect(task.present()).toEqual(hidden);
    expect(task.aiur()).toEqual(denied);
  }
});

// The present view hides the chat and leaves the task to its own read; the package has one access for both.
it('access taken away on an earlier page: both drop the lines at once, the package the task too', async () => {
  answers = { 'one/detail': detail(), 'one/conversation': page([3], 'b'), 'one/conversation?before=b': refused };
  const task = await open('one');
  expect(await task.loadOlder()).toBe(false);
  expect(task.present()).toEqual({ ...shown, lines: [] });
  expect(task.aiur()).toEqual({ status: 'denied', project: 'one', state: undefined, lines: [], gap: false });
});

it('long history: both page back to the start, but a change makes only the package forget earlier pages', async () => {
  answers = {
    'one/detail': detail(),
    'one/conversation': page([3], 'b'),
    'one/conversation?before=b': page([2], 'a'),
    'one/conversation?before=a': page([1]),
  };
  const task = await open('one');
  expect([await task.loadOlder(), await task.loadOlder(), await task.loadOlder()]).toEqual([true, true, false]);
  const all = ['Line 1', 'Line 2', 'Line 3'];
  expect(task.present().lines).toEqual(all);
  expect(task.aiur()).toMatchObject({ lines: all, gap: false });
  answers['one/conversation'] = page([3, 4], 'b');
  await task.poll();
  expect(task.present().lines).toEqual([...all, 'Line 4']);
  expect(task.aiur()).toMatchObject({ status: 'ready', lines: ['Line 3', 'Line 4'] });
});

it('disconnect and return: both keep what they had, say so, and take the newer answer', async () => {
  answers = { 'one/detail': detail(), 'one/conversation': page([3]) };
  const task = await open('one');
  answers = { 'one/detail': lost, 'one/conversation': lost };
  await task.poll();
  expect(task.present()).toEqual({ status: 'working', failed: true, lines: ['Line 3'] });
  expect(task.aiur()).toEqual({ ...ready, status: 'unavailable', project: 'one', lines: ['Line 3'] });
  answers = { 'one/detail': detail({ status: 'done', running: false }), 'one/conversation': page([3, 4]) };
  await task.poll();
  expect(task.present()).toEqual({ status: 'done', failed: false, lines: ['Line 3', 'Line 4'] });
  expect(task.aiur()).toEqual({ ...ready, project: 'one', state: 'Done', lines: ['Line 3', 'Line 4'] });
});

it('lost connection on an earlier page: the present view says nothing, the package marks a gap', async () => {
  answers = { 'one/detail': detail(), 'one/conversation': page([3], 'b'), 'one/conversation?before=b': lost };
  const task = await open('one');
  expect(await task.loadOlder()).toBe(false);
  expect(task.present()).toEqual({ ...shown, lines: ['Line 3'] });
  expect(task.aiur()).toEqual({ ...ready, project: 'one', lines: ['Line 3'], gap: true });
});

it('reopened ticket: the present view goes on as one task, the package starts a new opening', async () => {
  answers = {
    'one/detail': detail({ status: 'done', running: false }),
    'one/conversation': page([3], 'b'),
    'one/conversation?before=b': page([2]),
  };
  const task = await open('one');
  await task.loadOlder();
  expect(task.aiur()).toMatchObject({ state: 'Done', lines: ['Line 2', 'Line 3'] });
  answers['one/detail'] = detail({ generation: '2', version: 'v2' });
  await task.poll();
  expect(task.present()).toEqual({ ...shown, lines: ['Line 2', 'Line 3'] });
  expect(task.aiur()).toEqual({ ...ready, project: 'one', lines: ['Line 3'] });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../lib/api/client';
import { noteServerTime, serverNow } from '../../lib/api/server-clock';
import { BuildOrder } from './BuildOrder';
import { ACCESS, EXPECTED, MALFORMED, OBSERVED, ORDERS } from './order-fixtures';
import { loadCompareOrder, type CompareOrder, type OrderResult } from './compare-order';

vi.mock('./TicketConversation', () => ({
  TicketConversation: ({ ticket }: { ticket: { title: string } }) => <div>Chat: {ticket.title}</div>,
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));
vi.mock('./compare-order');
const { loadCompareOrder: loadPackage } = await vi.importActual<typeof import('./compare-order')>('./compare-order');
const load = vi.mocked(loadCompareOrder);

/** Puts something else in the package's place. */
const instead = (compare: (...args: Parameters<CompareOrder>) => unknown) =>
  load.mockImplementation(async () => compare as CompareOrder);
const answers = (result: OrderResult) => instead(() => result);
/** The package itself, watched. */
async function watched() {
  const compare = vi.fn<CompareOrder>(await loadPackage());
  instead(compare);
  return compare;
}
beforeEach(() => {
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '1');
  load.mockReset().mockImplementation(loadPackage);
  noteServerTime(new Headers({ date: new Date(OBSERVED).toUTCString() }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function show(order: object, access: string | undefined = ACCESS) {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith('/build-order') ? { features: [], plan: 'plan', source: 'off', access_generation: access } : order,
  );
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <BuildOrder gameId="game-a" creatorId="owner" presentation="activity" />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  await act(async () => void (await Promise.allSettled(load.mock.results.map(({ value }) => value))));
  return { ...view, client };
}

/** The view's markup, without the ids React numbers per render. */
async function markup(order: object, access?: string) {
  const { container, unmount } = await show(order, access);
  const html = container.innerHTML.replaceAll(/[:«_]r[\w]+[:»_]/gu, 'id');
  unmount();
  return html;
}

const cases = Object.entries({ ...ORDERS, ...MALFORMED });

it.each(cases)('shows today’s view of %s with the switch off, and when the package fails', async (_n, order) => {
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '');
  const today = await markup(order);
  expect(load).not.toHaveBeenCalled();

  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '1');
  load.mockRejectedValue(new Error('no such chunk'));
  expect(await markup(order)).toBe(today);
  instead(() => {
    throw new Error('broken');
  });
  expect(await markup(order)).toBe(today);
  for (const result of [{ kind: 'denied' }, { kind: 'invalid' }, { ok: true, countIn: 1, countOut: 1 }]) {
    instead(() => result);
    expect(await markup(order)).toBe(today);
  }
});

it.each(Object.entries(ORDERS))('gives today’s view of %s back when it is switched off again', async (_n, order) => {
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '');
  const today = await markup(order);
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '1');
  const compare = await watched();
  expect(await markup(order)).not.toBe(today);
  const calls = compare.mock.calls.length;
  expect(calls).toBeGreaterThan(0);
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '');
  expect(await markup(order)).toBe(today);
  expect(compare).toHaveBeenCalledTimes(calls);
});

it.each([
  ['lost a step', { rows: [{ id: '10', rank: 0 }] }],
  ['sorted the steps again', { rows: ['11', '10'].map((id, rank) => ({ id, rank })) }],
  ['changed a rank', { rows: ['10', '11'].map((id) => ({ id, rank: 0 })) }],
  ['counted fewer out than in', { counts: { input: 2, output: 1 } }],
])('shows today’s view when the package %s', async (_name, wrong) => {
  const order = ORDERS['needs a later step'];
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '');
  const today = await markup(order);
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '1');
  answers({ ...EXPECTED['needs a later step'], ...wrong } as OrderResult);
  expect(await markup(order)).toBe(today);
});

const titles = () =>
  screen.getAllByRole('button').map((card) => card.querySelector('.ogm-work-card-title')?.textContent);

it.each([
  ['needs a later step', ['Step 10', 'Step 11'], ['Needs #11 first']],
  ['prerequisite left out', ['Step 10'], ['Needs an unknown task']],
  ['closed without proof', ['Step 11', 'Step 10'], ['#11 not proven']],
  ['loop', ['Step 10', 'Step 11'], ['Needs #11 first', 'Loop', 'Loop']],
  ['changed rank', ['Step 11', 'Step 10'], []],
  ['old copy', ['Step 11'], ['Old copy', 'Needs unknown']],
] as const)('draws the package’s answer for: %s', async (name, rows, notices) => {
  const { container } = await show(ORDERS[name]);
  expect(titles()).toEqual(rows);
  expect([...container.querySelectorAll('.ogm-glass-tag')].map((tag) => tag.textContent)).toEqual(notices);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('never calls a closed step done or playable', async () => {
  const { container } = await show(ORDERS['closed without proof']);
  expect(screen.getByRole('button', { name: /Step 11/ })).toHaveTextContent('Closed');
  expect(container.querySelector('.activity-build-order')).not.toHaveTextContent(/done|playable|complete/iu);
});

it('hands the package this game, this stretch of access and the time', async () => {
  const compare = await watched();
  await show(ORDERS.loop);
  const [snapshot, reader] = compare.mock.lastCall!;
  const { project, revision, grant } = snapshot;
  expect(reader).toMatchObject({ project, revision, grant, readable: ['10', '11'] });
  expect(project).toBe('game-a');
  expect(grant).toBe(ACCESS);
});

it.each(['2020-01-01', '2031-01-01'])('gives the server’s time on a phone that thinks it is %s', async (phone) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(phone) });
  const compare = await watched();
  await show(ORDERS.loop);
  const [snapshot, reader] = compare.mock.lastCall!;
  // The package refuses parts of a millisecond.
  expect(Number.isInteger(reader!.asOfMs)).toBe(true);
  expect(reader!.asOfMs).toBeGreaterThanOrEqual(snapshot.observedMs);
  expect(serverNow()! - reader!.asOfMs).toBeLessThan(60_000);
});

it('also says what holds a step up beside a loop', async () => {
  answers({ ...EXPECTED.loop, holds: [{ ticket: '11', reason: 'restricted prerequisite' }] });
  const { container } = await show(ORDERS.loop);
  const second = container.querySelectorAll('.activity-build-noted')[1];
  expect([...second!.querySelectorAll('.ogm-glass-tag')].map((tag) => tag.textContent)).toEqual([
    'Needs an unknown task',
    'Loop',
  ]);
});

it('calls only a closed prerequisite unproven in an old copy', async () => {
  const holds = [{ ticket: '10', on: '11', reason: 'stale evidence' as const }];
  answers({ ...EXPECTED['changed rank'], stale: true, holds });
  await show(ORDERS['changed rank']);
  expect(screen.queryByText('#11 not proven')).toBeNull();
  cleanup();
  await show(ORDERS['closed without proof']);
  expect(screen.getByText('#11 not proven')).toBeVisible();
});

it('opens a step that today’s view cannot show', async () => {
  await show(ORDERS['prerequisite left out']);
  fireEvent.click(screen.getByRole('button', { name: /Step 10/ }));
  expect(screen.getByText('Chat: Step 10')).toBeVisible();
});

it.each([
  ['the plan was read under other access than the reader has now', ORDERS.loop, 'access-2'],
  ['the plan does not say under which access it was read', { ...ORDERS.loop, access_generation: undefined }, ACCESS],
  ['the list does not say which access the reader has', ORDERS.loop, ''],
])('shows today’s view when %s', async (_name, order, access) => {
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '');
  const today = await markup(order, access);
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '1');
  expect(await markup(order, access)).toBe(today);
});

it('takes the steps away when the server refuses the reader', async () => {
  const { client } = await show(ORDERS.loop);
  expect(titles()).toHaveLength(2);
  client
    .getQueryCache()
    .find({ queryKey: ['build-order', 'owner', 'game-a', 'plan'] })!
    .setState({ status: 'error', error: new ApiError(403, null) });
  await waitFor(() => expect(screen.queryAllByRole('button', { name: /Step/ })).toEqual([]));
  expect(screen.getByRole('alert')).toBeVisible();
});

it('reads nothing the present view does not read', async () => {
  vi.mocked(api).mockClear();
  await show(ORDERS.loop);
  expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual([
    '/games/game-a/build-order',
    '/games/game-a/build-order/plan',
  ]);
});

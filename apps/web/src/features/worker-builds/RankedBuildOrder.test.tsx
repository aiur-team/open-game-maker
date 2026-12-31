import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../lib/api/client';
import { noteServerTime, serverNow } from '../../lib/api/server-clock';
import { BuildOrder } from './BuildOrder';
import { ACCESS, EXPECTED, MALFORMED, OBSERVED, ORDERS } from './order-fixtures';
import { loadOrderPackage, type CompareOrder, type OrderResult } from './compare-order';

vi.mock('./TicketConversation', () => ({
  TicketConversation: ({ ticket }: { ticket: { title: string } }) => <div>Chat: {ticket.title}</div>,
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));
vi.mock('./compare-order');
const { loadOrderPackage: loadPackage } = await vi.importActual<typeof import('./compare-order')>('./compare-order');
const load = vi.mocked(loadOrderPackage);

/** Puts something else in the place of the package's comparison. */
const instead = (compare: (...args: Parameters<CompareOrder>) => unknown) =>
  load.mockImplementation(async () => ({ ...(await loadPackage()), compareOrder: compare as CompareOrder }));
const answers = (result: OrderResult) => instead(() => result);
/** The package itself, watched. */
async function watched() {
  const compare = vi.fn<CompareOrder>((await loadPackage()).compareOrder);
  instead(compare);
  return compare;
}
beforeEach(() => {
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', '1');
  load.mockReset().mockImplementation(loadPackage);
  noteServerTime(new Headers({ date: new Date(OBSERVED).toUTCString() }));
});
afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function show(order: object, access: string | undefined = ACCESS, desktop = false) {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith('/build-order') ? { features: [], plan: 'plan', source: 'off', access_generation: access } : order,
  );
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <BuildOrder gameId="game-a" creatorId="owner" presentation="activity" activityDesktop={desktop} />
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
  ['needs a later step', ['Step 10', 'Step 11'], ['Waits for Step 11']],
  ['prerequisite left out', ['Step 10'], ['Waits for a task outside this plan']],
  ['closed without proof', ['Step 11', 'Step 10'], ['Step 11 was closed, not finished']],
  [
    'loop',
    ['Step 10', 'Step 11'],
    ['Waits for Step 11', 'They wait for each other', 'Waits for Step 10', 'They wait for each other'],
  ],
  ['changed rank', ['Step 11', 'Step 10'], ['Waits for Step 11']],
  ['old copy', ['Step 11'], ['What it waits for is not known']],
] as const)('draws the package’s answer for: %s', async (name, rows, notices) => {
  const { container } = await show(ORDERS[name]);
  expect(titles()).toEqual(rows);
  expect([...container.querySelectorAll('.activity-build-note')].map((note) => note.textContent)).toEqual(notices);
  expect(screen.queryByText('Old copy') !== null).toBe(name === 'old copy');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('never calls a closed step done or playable', async () => {
  const { container } = await show(ORDERS['closed without proof']);
  expect(screen.getByRole('button', { name: /Step 11/ })).toHaveTextContent('Closed');
  expect(container.querySelector('.activity-build-cards')).not.toHaveTextContent(/done|playable|complete/iu);
});

it('calls a step done, as today, once it landed', async () => {
  const order = ORDERS['closed without proof'];
  await show({
    ...order,
    tickets: order.tickets.map((step) => ({ ...step, ...(step.id === '11' && { status: 'done', landed: true }) })),
  });
  expect(screen.getByRole('button', { name: /Step 11/ })).toHaveTextContent('Done');
  expect(screen.queryByText('Step 11 was closed, not finished')).toBeNull();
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

it('says that a copy is old after five minutes in which nobody touched the page', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(OBSERVED) });
  await show(ORDERS['changed rank']);
  // Nobody touches the page, so it stops reading (lib/awake) and nothing else draws it again.
  focusManager.setFocused(false);
  await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
  expect(screen.queryByText('Old copy')).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(2 * 60_000));
  expect(screen.getByText('Old copy')).toBeVisible();
  expect(screen.getByText('Waits for Step 11')).toBeVisible();
});

it('also says what holds a step up beside a loop', async () => {
  answers({ ...EXPECTED.loop, holds: [{ ticket: '11', reason: 'restricted prerequisite' }] });
  const { container } = await show(ORDERS.loop);
  const second = container.querySelectorAll('.activity-build-noted')[1];
  expect([...second!.querySelectorAll('.activity-build-note')].map((tag) => tag.textContent)).toEqual([
    'Waits for a task outside this plan',
    'They wait for each other',
  ]);
});

it('calls only a closed prerequisite unproven in an old copy', async () => {
  const holds = [{ ticket: '10', on: '11', reason: 'stale evidence' as const }];
  answers({ ...EXPECTED['changed rank'], stale: true, holds });
  await show(ORDERS['changed rank']);
  expect(screen.queryByText('Step 11 was closed, not finished')).toBeNull();
  expect(screen.getByText('Waits for Step 11')).toBeVisible();
  cleanup();
  answers({ ...EXPECTED['closed without proof'], stale: true, holds });
  await show(ORDERS['closed without proof']);
  expect(screen.getByText('Step 11 was closed, not finished')).toBeVisible();
});

it('never names or counts prerequisites outside the reader’s list', async () => {
  const holds = [
    { ticket: '10', reason: 'restricted prerequisite' as const },
    { ticket: '10', on: 'secret/7', reason: 'missing prerequisite' as const },
    { ticket: '10', on: 'secret/8', reason: 'missing prerequisite' as const },
  ];
  answers({ ...EXPECTED['prerequisite left out'], holds });
  const { container } = await show(ORDERS['prerequisite left out']);
  expect(screen.getAllByText('Waits for a task outside this plan')).toHaveLength(1);
  expect(container).not.toHaveTextContent('secret');
  expect(screen.queryByRole('link')).toBeNull();
});

it('asks the package once for the waits, with its own result as it came', async () => {
  const real = await loadPackage();
  const compareOrder = vi.fn(real.compareOrder);
  const summarizePrerequisites = vi.fn(real.summarizePrerequisites);
  load.mockResolvedValue({ compareOrder, summarizePrerequisites });
  await show(ORDERS['needs a later step']);
  expect(summarizePrerequisites).toHaveBeenCalledTimes(compareOrder.mock.calls.length);
  expect(summarizePrerequisites.mock.lastCall?.[0]).toBe(compareOrder.mock.results.at(-1)?.value);
});

it('says what is open before what is only not proven', async () => {
  const [ten, eleven] = ORDERS['needs a later step'].tickets;
  const step = (id: string, said: object) => ({ ...eleven, id, number: Number(id), title: `Step ${id}`, ...said });
  const tickets = [
    { ...ten, needs: ['12', '11'] },
    step('11', { status: 'queued', needs: [] }),
    step('12', { status: 'closed', needs: [] }),
  ];
  const waves = [{ index: 1, tickets: ['10', '11', '12'] }];
  await show({ ...ORDERS['needs a later step'], tickets, waves, edges: [] });
  expect(screen.getAllByRole('link').map((wait) => wait.textContent)).toEqual([
    'Waits for Step 11',
    'Step 12 was closed, not finished',
  ]);
});

it('names a step of the plan that has no ticket yet, which nobody can go to, and draws no card for it', async () => {
  const [ten, eleven] = ORDERS['needs a later step'].tickets;
  const tickets = [
    { ...ten, needs: ['11'], unfiled: ['Compose the music'] },
    { ...eleven, needs: [] },
  ];
  const { container } = await show({ ...ORDERS['needs a later step'], tickets, edges: [] });
  const notes = [...container.querySelectorAll('.activity-build-note')];
  expect(notes.map((note) => note.textContent)).toEqual([
    'Waits for Compose the music (not in this list)',
    'Waits for Step 11',
  ]);
  expect(notes.map((note) => note.getAttribute('href') !== null)).toEqual([false, true]);
  expect(titles()).toEqual(['Step 10', 'Step 11']);
});

it('says beside a known wait that a step also needs something outside the list, and never what', async () => {
  const [ten, eleven] = ORDERS['needs a later step'].tickets;
  const tickets = [
    { ...ten, needs: ['11'], outside: true },
    { ...eleven, needs: [] },
  ];
  const { container } = await show({ ...ORDERS['needs a later step'], tickets, edges: [] });
  const notes = [...container.querySelectorAll('.activity-build-note')];
  expect(notes.map((note) => note.textContent)).toEqual(['Waits for Step 11', 'Waits for a task outside this plan']);
  expect(notes.map((note) => note.getAttribute('href') !== null)).toEqual([true, false]);
});

it('names a ticket outside the plan that the server names, and never calls it finished without proof', async () => {
  const [ten, eleven] = ORDERS['needs a later step'].tickets;
  const linesOf = async (beyond: object[]) => {
    const tickets = [
      { ...ten, needs: [], beyond },
      { ...eleven, needs: [] },
    ];
    const { container, unmount } = await show({ ...ORDERS['needs a later step'], tickets, edges: [] });
    const notes = [...container.querySelectorAll('.activity-build-note')];
    const said = notes.map((note) => note.textContent);
    expect(notes.some((note) => note.hasAttribute('href'))).toBe(false);
    expect(titles()).toEqual(['Step 10', 'Step 11']);
    unmount();
    return said;
  };
  expect(await linesOf([{ title: 'Ending scene', closed: false }])).toEqual([
    'Waits for Ending scene (not in this list)',
  ]);
  expect(await linesOf([{ title: 'Moss floor', closed: true }])).toEqual(['Moss floor was closed, not finished']);
  expect(await linesOf([{ title: 'Echo' }])).toEqual(['Waits for Echo (not in this list)']);
  expect(await linesOf([{ title: 'Lantern light', closed: true, landed: true }])).toEqual([]);
  expect(await linesOf([{ closed: false }])).toEqual(['Waits for a task outside this plan']);
});

it('says two reasons at a card and how many more there are, which opens the task', async () => {
  const [ten, eleven] = ORDERS['needs a later step'].tickets;
  const step = (id: string) => ({ ...eleven, id, number: Number(id), title: `Step ${id}`, needs: [] });
  const tickets = [
    { ...ten, needs: ['11', '12'], unfiled: ['Compose the music'], outside: true },
    step('11'),
    step('12'),
  ];
  const waves = [{ index: 1, tickets: ['10', '11', '12'] }];
  const { container } = await show({ ...ORDERS['needs a later step'], tickets, waves, edges: [] });
  const notes = [...container.querySelectorAll('.activity-build-note')];
  expect(notes).toHaveLength(3);
  expect(notes.at(-1)).toHaveTextContent(/^and 2 more$/u);
  fireEvent.click(notes.at(-1)!);
  expect(screen.getByText('Chat: Step 10')).toBeVisible();
});

it('shortens a long title at a card, never what is said of it', async () => {
  const [eleven, ten] = ORDERS['closed without proof'].tickets;
  const title = 'Door behind the waterfall that opens with a lantern';
  await show({ ...ORDERS['closed without proof'], tickets: [{ ...eleven, title }, ten] });
  expect(screen.getByRole('link')).toHaveTextContent(/^Door behind the waterfall that… was closed, not finished$/u);
});

it.each([true, false])('gives every card the colours of today’s view (computer: %s)', async (desktop) => {
  const bars = async (on: string) => {
    vi.stubEnv('VITE_RANKED_BUILD_ORDER', on);
    const { container, unmount } = await show(ORDERS['changed rank'], ACCESS, desktop);
    const cards = [...container.querySelectorAll('.activity-build-cards .ogm-work-card-media')];
    const found = cards.map((card) => card.getAttribute('data-bar'));
    unmount();
    return found;
  };
  const today = await bars('');
  expect(today).toEqual(desktop ? [null, null] : ['work', 'work']);
  expect(await bars('1')).toEqual(today);
});

it('goes from a wait to the step it names, and says nothing of what a closed step waited for', async () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  const { unmount } = await show(ORDERS['needs a later step']);
  fireEvent.click(screen.getByRole('link', { name: 'Waits for Step 11' }));
  const later = screen.getByRole('button', { name: /Step 11/ });
  expect(later).toHaveFocus();
  expect(scroll.mock.contexts[0]).toContainElement(later);
  unmount();
  const [ten, eleven] = ORDERS['needs a later step'].tickets;
  await show({ ...ORDERS['needs a later step'], tickets: [{ ...ten, status: 'closed' }, eleven] });
  expect(screen.queryByRole('link')).toBeNull();
});

it('keeps the totals of today’s view', async () => {
  const totals = { status: 'known', percent: 66, total: 119, observed_at: OBSERVED };
  const { container } = await show({ ...ORDERS.loop, progress: totals });
  expect(container.querySelector('.activity-build-metrics')).toHaveTextContent('Complete66%Total119');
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

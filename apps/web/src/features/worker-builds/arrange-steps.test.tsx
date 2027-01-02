import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../lib/api/client';
import { noteServerTime } from '../../lib/api/server-clock';
import { BuildOrder } from './BuildOrder';
import { ACCESS, OBSERVED, ORDERS } from './order-fixtures';

vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));
afterEach(() => vi.unstubAllEnvs());

const known = { status: 'known' };
const plan = (steps: number[]) => ({
  ...ORDERS['needs a later step'],
  progress: { ...known, total: steps.length, percent: 0 },
  waves: [{ index: 1, tickets: steps.map(String) }],
  tickets: steps.map((number) => ({ id: `${number}`, number, title: `Step ${number}`, status: 'queued' })),
});
const titles = () => [...document.querySelectorAll('.ogm-work-card-title')].map((title) => title.textContent);

/** The server as it is: it keeps the order, or refuses every move. */
function show({ source, refuses = false }: { source?: 'off'; refuses?: boolean }) {
  let steps = [10, 11, 12];
  const moves: unknown[] = [];
  let gate: Promise<void> | undefined;
  vi.mocked(api).mockImplementation(async (path, init) => {
    if (path.endsWith('/plan/move')) {
      const move = init!.json as { step: number; before: number | null };
      moves.push(move);
      await gate;
      if (refuses) throw new Error('refused');
      const rest = steps.filter((step) => step !== move.step);
      rest.splice(move.before === null ? rest.length : rest.indexOf(move.before), 0, move.step);
      steps = rest;
      return { steps };
    }
    if (path.endsWith('/build-order'))
      return {
        ...(source ? { features: [], plan: 'plan', source } : { features: ['plan'] }),
        access_generation: ACCESS,
      };
    return plan(steps);
  });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <BuildOrder gameId="game-a" creatorId="owner" presentation="activity" />
    </QueryClientProvider>,
  );
  const hold = () => {
    let open = () => {};
    gate = new Promise((resolve) => (open = resolve));
    return () => open();
  };
  return { client, moves, hold };
}

it.each(['', '1'])('moves a step with its handle and keeps it there (ranked view "%s")', async (ranked) => {
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', ranked);
  noteServerTime(new Headers({ date: new Date(OBSERVED).toUTCString() }));
  const { moves } = show({ source: 'off' });
  const pencil = await screen.findByRole('button', { name: 'Change the order' });
  if (ranked) await waitFor(() => expect(document.querySelector('.activity-build-noted')).not.toBeNull());
  expect(screen.queryByRole('button', { name: /^Move / })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Change the order', pressed: false }));
  expect(pencil).toBeDefined();
  const handle = () => screen.getByRole('button', { name: 'Move Step 12' });
  fireEvent.click(handle());
  fireEvent.keyDown(handle(), { key: 'ArrowUp' });
  await waitFor(() => expect(titles()).toEqual(['Step 10', 'Step 12', 'Step 11']));
  fireEvent.keyDown(handle(), { key: 'ArrowUp' });
  await waitFor(() =>
    expect(moves).toEqual([
      { step: 12, before: 11 },
      { step: 12, before: 10 },
    ]),
  );
  await waitFor(() => expect(titles()).toEqual(['Step 12', 'Step 10', 'Step 11']));
  expect(handle()).toHaveFocus();

  fireEvent.click(screen.getByRole('button', { name: 'Change the order', pressed: true }));
  expect(screen.queryByRole('button', { name: /^Move / })).toBeNull();
});

it('puts a step last, and back when the server refuses it', async () => {
  const { moves } = show({ source: 'off', refuses: true });
  fireEvent.click(await screen.findByRole('button', { name: 'Change the order' }));
  const handle = () => screen.getByRole('button', { name: 'Move Step 11' });
  fireEvent.click(handle());
  fireEvent.keyDown(handle(), { key: 'ArrowDown' });
  await waitFor(() => expect(moves).toEqual([{ step: 11, before: null }]));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Change could not be saved. Try again.'));
  await waitFor(() => expect(titles()).toEqual(['Step 10', 'Step 11', 'Step 12']));
});

it('keeps a step in its new place when the plan is read before the move has arrived', async () => {
  const { client, hold } = show({ source: 'off' });
  const arrived = hold();
  fireEvent.click(await screen.findByRole('button', { name: 'Change the order' }));
  const handle = () => screen.getByRole('button', { name: 'Move Step 12' });
  fireEvent.click(handle());
  fireEvent.keyDown(handle(), { key: 'ArrowUp' });
  await waitFor(() => expect(titles()).toEqual(['Step 10', 'Step 12', 'Step 11']));
  await act(() => client.refetchQueries({ queryKey: ['build-order'] }));
  expect(titles()).toEqual(['Step 10', 'Step 12', 'Step 11']);
  await act(async () => arrived());
  await waitFor(() => expect(client.isFetching() + client.isMutating()).toBe(0));
  expect(titles()).toEqual(['Step 10', 'Step 12', 'Step 11']);
});

it('offers no handles for an order that is not OGM’s own', async () => {
  show({});
  await screen.findByText('Step 10');
  expect(screen.queryByRole('button', { name: 'Change the order' })).toBeNull();
});

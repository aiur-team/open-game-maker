import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { TicketConversation } from '../worker-builds/TicketConversation';
import { useOpenWork, withOpenWork } from '../worker-builds/useOpenWork';
import { RequestWorkRows } from './RequestWorkRows';
import { picturedTickets } from './taskScopes';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

vi.mock('../worker-builds/TicketConversation', () => ({
  TicketConversation: ({ ticket }: Parameters<typeof TicketConversation>[0]) => (
    <div role="dialog" aria-label={ticket.title}>
      {ticket.ticket}
    </div>
  ),
}));
afterEach(() => vi.restoreAllMocks());

type Work = Parameters<typeof withOpenWork>[1][number];
const work = (kind: Work['kind'], number: string, rest: Partial<Work> = {}): Work => ({
  gameId: 'g1',
  gameTitle: 'Helm',
  kind,
  number,
  ticket: kind === 'ticket' ? number : null,
  title: `${kind} ${number}`,
  state: 'open',
  percent: 0,
  ...rest,
});
const LIST = [
  work('pull', '1', { ticket: '2', state: 'red', percent: 50 }),
  work('pull', '9', { state: 'draft', percent: 20 }),
  work('ticket', '1'),
  work('ticket', '2', { state: 'red', percent: 50 }),
  work('ticket', '90', { gameId: 'core', gameTitle: 'Open Game Maker', state: 'green', percent: 80, ticket: null }),
];
const agent = { ticket: 'g1:2', title: 'ticket 2', percent: null, etaSeconds: null, state: 'in-progress' };

function list(scope: 'all' | 'game' | 'chat', ticket?: string) {
  render(
    <RequestWorkRows
      workers={withOpenWork([agent], LIST)}
      pastTasks={[]}
      cards={[]}
      scope={scope}
      context={scope === 'all' ? undefined : { gameId: 'g1', ticket }}
      gameTitles={new Map()}
      gameCovers={new Map()}
      taskImages={new Map()}
    />,
  );
}

it('lists each open ticket and pull request once, with its stage, bar and game', () => {
  list('all');
  const section = screen.getByRole('region', { name: /Working/ });
  expect(section).toHaveTextContent('Working 5');
  for (const words of ['Checks failed', 'Draft', 'Not started', 'Checks passed', '80%', 'Open Game Maker', 'Helm'])
    expect(section).toHaveTextContent(words);
  // Its agent's row stays, on the bar of its stage while nobody has reported a number.
  expect(screen.getByRole('button', { name: /ticket 2/ })).toHaveTextContent(/50%.*Working/);
});

it("opens a pull request in its ticket's window, and nothing for one without a ticket", () => {
  list('game');
  fireEvent.click(screen.getByRole('button', { name: /pull 1/ }));
  expect(within(screen.getByRole('dialog', { name: 'ticket 2' })).getByText('2')).toBeVisible();
  expect(screen.getByText('pull 9')).toBeVisible();
  expect(screen.queryByRole('button', { name: /pull 9/ })).toBeNull();
  expect(screen.queryByText('ticket 90')).toBeNull();
});

it('keeps a pull request with the same number out of a chat about one ticket', () => {
  list('chat', '1');
  expect(screen.getByText('ticket 1')).toBeVisible();
  expect(screen.queryByText('pull 1')).toBeNull();
});

it('asks for no picture of its own per row', () => {
  expect(picturedTickets([], withOpenWork([agent], LIST), 'all', undefined, true)).toEqual([
    { gameId: 'g1', ticket: '2' },
  ]);
});

it.each([
  ['no open work is an empty list', () => Response.json({ work: [], stale: false }), false, []],
  ['a refusal empties the list and says so', () => new Response('{}', { status: 401 }), true, []],
  ['a list that could not be read whole says so', () => Response.json({ work: LIST, stale: true }), true, LIST],
])('%s', async (_name, answer, error, listed) => {
  const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer());
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(({ open }) => useOpenWork('u1', 's1', open), {
    wrapper,
    initialProps: { open: false },
  });
  expect(asked).not.toHaveBeenCalled();
  rerender({ open: true });
  await waitFor(() => expect(asked).toHaveBeenCalled());
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(result.current).toEqual({ error, work: listed });
});

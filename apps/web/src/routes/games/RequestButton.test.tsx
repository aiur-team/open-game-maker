import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { commandFixture } from '../../features/commands-inbox/fixtures';
import { RequestButton } from './RequestButton';

const account = vi.hoisted(() => ({ capability: 'creator' }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u' }, session: { id: 's' } } }),
}));
vi.mock('../../lib/api/capability', () => ({
  useCapability: () => ({ data: { capability: account.capability }, isPending: false }),
}));

const game = { id: 'g_1', slug: 'blobs', title: 'Blobs' };
let answer: (response: Response) => void;
const commands = (...items: unknown[]) =>
  new Response(JSON.stringify({ commands: items }), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  account.capability = 'creator';
  const held = new Promise<Response>((resolve) => (answer = resolve));
  vi.stubGlobal('fetch', async () => (await held).clone());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const Where = () => {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
};
function show(props: Partial<Parameters<typeof RequestButton>[0]> = {}, client = new QueryClient()) {
  client.setDefaultOptions({ queries: { retry: false } });
  const tree = (more: typeof props = {}) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/all']}>
        <RequestButton game={game} {...props} {...more} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  return (more: typeof props) => view.rerender(tree(more));
}

it('stays away without requests and reports once per opening that the row is final', async () => {
  const settled = vi.fn();
  const again = show({ onInitialSettled: settled, initialSelectionKey: 'first' });
  expect(settled).not.toHaveBeenCalled();
  answer(commands());
  await waitFor(() => expect(settled).toHaveBeenCalledOnce());
  expect(screen.queryByRole('button')).toBeNull();
  again({ initialSelectionKey: 'first' });
  expect(settled).toHaveBeenCalledOnce();
  again({ initialSelectionKey: 'second' });
  await waitFor(() => expect(settled).toHaveBeenCalledTimes(2));
});

it.each([
  ['creator', '/blobs/review'],
  ['player', '/all?menu=reviews'],
])('names the requests without a number on it and leads a %s to a list of them', async (capability, destination) => {
  account.capability = capability;
  show();
  answer(commands(commandFixture(), commandFixture({ command_id: 'm_4', decision_id: 'm_4' })));
  const button = await screen.findByRole('button', { name: '2 reviews waiting for Blobs' });
  expect(button).toHaveTextContent(/^$/);
  expect(button.closest('.games-request')).toHaveClass('is-late');
  fireEvent.click(button);
  expect(screen.getByText(destination)).toBeInTheDocument();
});

it.each([
  [500, 1],
  [403, 0],
])('has its final shape at once from what the menu knows; after a %i it shows %i', async (status, left) => {
  const client = new QueryClient();
  const task = (id: string, command = {}) => ({
    identity: { source: 'game', game_id: id },
    command: commandFixture(command),
  });
  client.setQueryData(['tasks', 'u', 's'], {
    tasks: [task('g_1'), task('g_2'), task('g_1', { text_only: true })],
    incomplete: false,
  });
  show({}, client);
  const button = screen.getByRole('button', { name: '1 review waiting for Blobs' });
  expect(button.closest('.games-request')).not.toHaveClass('is-late');
  answer(new Response('{"error":"no"}', { status, headers: { 'content-type': 'application/json' } }));
  await waitFor(() => expect(client.isFetching()).toBe(0));
  await waitFor(() => expect(screen.queryAllByRole('button')).toHaveLength(left));
});

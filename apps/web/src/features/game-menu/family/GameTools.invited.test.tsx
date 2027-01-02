import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { GameTool } from './GameTool';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const owner = { email: 'owner@example.test', name: 'Owner', userId: 'owner', role: 'admin', access: 'edit' };
const added = { email: 'added@example.test', name: null, userId: null, role: 'player', access: 'play' };

function openAccess(invited: string[] | undefined, ...more: object[]) {
  const list = { users: [owner, added, ...more], ...(invited && { invited }) };
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/v1/invites' && init?.method === 'POST')
      list.invited = [...(list.invited ?? []), (JSON.parse(String(init.body)) as { email: string }).email];
    if (init?.method === 'DELETE')
      list.invited = list.invited?.filter((email) => path !== `/api/v1/games/g1/invited/${encodeURIComponent(email)}`);
    return new Response(JSON.stringify(path === '/api/v1/invites' ? {} : list), {
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <GameTool tool="access" game={{ id: 'g1', ownerId: 'owner', canManageAccess: true }} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/* #3967: the host sent an invite and could not find it in the game. */
it('shows a friend under Invited as soon as the invitation is sent', async () => {
  openAccess([]);
  const before = await screen.findByRole('list', { name: 'Invited' });
  expect(within(before).getAllByRole('listitem')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Invite by email' }));
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'friend@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));

  const row = await screen.findByText('friend@example.test');
  const invited = screen.getByRole('list', { name: 'Invited' });
  expect(invited).toContainElement(row);
  expect(row.closest('li')).toHaveTextContent('Invited · Player');
  expect(screen.getByText('Invited', { selector: '.mf-access-section' })).toHaveTextContent('Invited 2');
  // The switch would change nothing before the friend has opened the email.
  expect(within(row.closest('li')!).queryByRole('group')).toBeNull();
  expect(within(invited).getByRole('group', { name: 'added@example.test access' })).toBeVisible();
});

it('takes an open invitation back', async () => {
  openAccess(['friend@example.test', 'kim@example.test']);
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel the invitation of friend@example.test' }));
  await waitFor(() => expect(screen.queryByText('friend@example.test')).toBeNull());
  expect(screen.getByText('kim@example.test')).toBeVisible();
});

/* #5123: the invitation still lets a person with an account in, so it can be taken back here too. */
it('offers to take back the invitation of someone who has an account', async () => {
  openAccess([], {
    email: 'kit@example.test',
    name: 'Kit',
    userId: 'kit',
    role: 'player',
    access: 'hide',
    invited: true,
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel the invitation of Kit' }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/games/g1/invited/kit%40example.test',
      expect.objectContaining({ method: 'DELETE' }),
    ),
  );
});

it('works with a server that names no invitations yet', async () => {
  openAccess(undefined);
  await waitFor(() => expect(screen.getByRole('list', { name: 'Invited' })).toBeVisible());
  expect(within(screen.getByRole('list', { name: 'Invited' })).getAllByRole('listitem')).toHaveLength(1);
});

/* #4503: whoever owns the game, an administrator keeps every right on it, so the list offers nothing to change. */
it('lists an administrator without an access switch', async () => {
  openAccess([], { email: 'admin@example.test', name: 'Admin', userId: 'admin', role: 'admin', access: 'edit' });
  const users = await screen.findByRole('list', { name: 'Users' });
  expect(within(users).getByRole('listitem')).toHaveTextContent('Admin');
  expect(within(users).queryByRole('group')).toBeNull();
});

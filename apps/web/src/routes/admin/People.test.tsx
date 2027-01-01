import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { adminRequest } from './api';
import { Users } from './Users';

vi.mock('./api', () => ({
  adminKeys: { users: () => ['users'] },
  adminRequest: vi.fn(),
  invalidateAdmin: vi.fn(),
  useAdminMe: () => ({
    data: { platformRole: 'admin', capability: 'creator', user: { email: 'admin@example.test' } },
  }),
  useAllowedUsers: () => ({
    data: {
      users: [
        { email: 'admin@example.test', name: 'Admin', role: 'admin', lastSignInAt: '2026-12-12T00:00:00Z' },
        { email: 'casey@example.test', name: 'Casey', role: 'maker', lastSignInAt: '2026-12-12T01:00:00Z' },
        { email: 'kim@example.test', name: 'Kim', role: 'player', lastSignInAt: '2026-12-12T01:00:00Z' },
        { email: 'pending@example.test', role: 'player', lastSignInAt: null },
      ],
    },
  }),
  useAdminBudget: () => ({}),
}));

afterEach(() => {
  cleanup();
  vi.mocked(adminRequest).mockReset();
  vi.unstubAllGlobals();
});

const renderPeople = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Users />
      </MemoryRouter>
    </QueryClientProvider>,
  );

it('preserves the People role draft and focus across a rotation', () => {
  const viewport = new EventTarget();
  let sideways = true;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('landscape') && sideways,
    addEventListener: viewport.addEventListener.bind(viewport),
    removeEventListener: viewport.removeEventListener.bind(viewport),
  }));
  renderPeople();

  const member = screen.getByRole('button', { name: 'Casey Maker' });
  member.focus();
  fireEvent.click(member);
  const player = () => within(screen.getByRole('dialog', { name: 'Casey' })).getByRole('button', { name: 'Player' });
  fireEvent.click(player());

  for (const next of [false, true]) {
    act(() => {
      sideways = next;
      viewport.dispatchEvent(new Event('change'));
    });
    expect(player()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('dialog', { name: 'Casey' })).toContainElement(document.activeElement as HTMLElement);
  }

  fireEvent.keyDown(screen.getByRole('dialog', { name: 'Casey' }), { key: 'Escape' });
  expect(member).toHaveFocus();
});

it('keeps a failed People resend out of another member’s role dialog', async () => {
  let rejectResend!: (error: Error) => void;
  vi.mocked(adminRequest).mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectResend = reject;
      }),
  );
  renderPeople();

  const resend = screen.getByRole('button', { name: 'Resend the invite to pending@example.test' });
  fireEvent.click(resend);
  await waitFor(() => expect(resend).toBeDisabled());
  fireEvent.click(screen.getByRole('button', { name: 'Casey Maker' }));
  const sheet = screen.getByRole('dialog', { name: 'Casey' });
  const done = within(sheet).getByRole('button', { name: 'Done' });
  await act(async () => rejectResend(new Error('Mail unavailable')));

  await waitFor(() => expect(done).toBeEnabled());
  expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.keyDown(sheet, { key: 'Escape' });
  expect(screen.getByRole('alert')).toHaveTextContent('Invite to pending@example.test could not be sent. Try again.');
});

it('shows a failed role change only for the user whose change failed', async () => {
  vi.mocked(adminRequest).mockRejectedValueOnce(new Error('Role update unavailable'));
  renderPeople();

  fireEvent.click(screen.getByRole('button', { name: 'Casey Maker' }));
  const casey = screen.getByRole('dialog', { name: 'Casey' });
  fireEvent.click(within(casey).getByRole('button', { name: 'Player' }));
  fireEvent.click(within(casey).getByRole('button', { name: 'Done' }));
  expect(await within(casey).findByRole('alert')).toHaveTextContent('Change could not be saved. Try again.');
  fireEvent.keyDown(casey, { key: 'Escape' });

  fireEvent.click(screen.getByRole('button', { name: 'Kim Player' }));
  const kim = screen.getByRole('dialog', { name: 'Kim' });
  expect(within(kim).queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.keyDown(kim, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: 'Invite someone' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('returns keyboard focus to the member after canceling removal', () => {
  renderPeople();

  const member = screen.getByRole('button', { name: 'Casey Maker' });
  member.focus();
  fireEvent.click(member);
  const sheet = screen.getByRole('dialog', { name: 'Casey' });
  const remove = within(sheet).getByRole('button', { name: 'Remove user' });
  remove.focus();
  fireEvent.click(remove);

  const confirm = screen.getByRole('alertdialog', { name: 'Remove user?' });
  const cancel = within(confirm).getByRole('button', { name: 'Cancel' });
  expect(cancel).toHaveFocus();
  fireEvent.keyDown(cancel, { key: 'Escape' });
  expect(confirm).not.toBeInTheDocument();
  expect(member).toHaveFocus();
});

it('invites a maker, and keeps what was typed when the invite fails', async () => {
  vi.mocked(adminRequest).mockRejectedValueOnce(new Error('Mail unavailable')).mockResolvedValueOnce({});
  renderPeople();
  fireEvent.click(screen.getByRole('button', { name: 'Invite someone' }));
  const dialog = screen.getByRole('dialog', { name: 'Invite someone' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Email' }), { target: { value: 'new@example.test' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Maker' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('User could not be added. Try again.');
  expect(within(dialog).getByRole('textbox', { name: 'Email' })).toHaveValue('new@example.test');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(adminRequest).toHaveBeenLastCalledWith('/admin/users', {
    method: 'POST',
    json: { email: 'new@example.test', role: 'maker' },
  });
});

it('opens an invited person, whose role can change and whose invite can be taken back', () => {
  renderPeople();
  const invited = within(screen.getByRole('list', { name: 'Invited to the app' }));
  expect(invited.getByRole('button', { name: 'Resend the invite to pending@example.test' })).toBeVisible();
  fireEvent.click(invited.getByRole('button', { name: /^pending@example.test/ }));
  const sheet = within(screen.getByRole('dialog', { name: 'pending@example.test' }));
  expect(sheet.getByRole('group', { name: 'Role' })).toBeVisible();
  expect(sheet.getByRole('button', { name: 'Remove user' })).toBeVisible();
});

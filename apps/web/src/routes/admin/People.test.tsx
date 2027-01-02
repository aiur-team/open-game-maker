import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { adminRequest } from './api';
import { Users } from './Users';

vi.mock('./api', () => ({
  adminKeys: { users: () => ['users'], settings: () => ['settings'], budget: () => ['budget'] },
  adminRequest: vi.fn(),
  invalidateAdmin: vi.fn(),
  useAdminMe: () => ({
    data: { platformRole: 'admin', capability: 'creator', user: { email: 'admin@example.test' } },
  }),
  useAllowedUsers: () => ({
    data: {
      users: [
        { email: 'admin@example.test', name: 'Admin', role: 'admin', lastSignInAt: '2026-12-12T00:00:00Z' },
        {
          email: 'casey@example.test',
          name: 'Casey',
          role: 'maker',
          lastSignInAt: '2026-12-12T01:00:00Z',
          weeklyBudget: { newGames: 19 },
        },
        { email: 'kim@example.test', name: 'Kim', role: 'player', lastSignInAt: '2026-12-12T01:00:00Z' },
        { email: 'pending@example.test', role: 'player', lastSignInAt: null },
      ],
    },
  }),
  useAdminBudget: () => ({
    data: {
      accounts: [
        { userId: 'u2', email: 'Casey@example.test', dailyMicroUsd: 10_000_000, remainingMicroUsd: 3_500_000 },
      ],
    },
  }),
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

it('saves only what changed: the role, the games a week and the most in a day', async () => {
  vi.mocked(adminRequest).mockResolvedValue({});
  renderPeople();
  const open = () => {
    fireEvent.click(screen.getByRole('button', { name: /^Casey/ }));
    return within(screen.getByRole('dialog', { name: 'Casey' }));
  };
  let sheet = open();
  expect(sheet.getByText('$3.50 left today')).toBeVisible();
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(adminRequest).not.toHaveBeenCalled();

  sheet = open();
  const daily = sheet.getByRole('textbox', { name: 'Most in a day' });
  fireEvent.change(daily, { target: { value: 'ten' } });
  expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
  fireEvent.change(daily, { target: { value: '12.5' } });
  fireEvent.click(sheet.getByRole('button', { name: 'More' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Admin' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(vi.mocked(adminRequest).mock.calls).toEqual([
    ['/admin/users/casey%40example.test', { method: 'PATCH', json: { role: 'admin' } }],
    ['/admin/users/casey%40example.test/weekly-budget', { method: 'PUT', json: { newGames: 20 } }],
    ['/admin/allowances/u2', { method: 'PUT', json: { dailyMicroUsd: 12_500_000 } }],
  ]);
});

it('goes past the most games a week to no limit, and back', () => {
  renderPeople();
  fireEvent.click(screen.getByRole('button', { name: /^Casey/ }));
  const sheet = within(screen.getByRole('dialog', { name: 'Casey' }));
  const more = sheet.getByRole('button', { name: 'More' });
  fireEvent.click(more);
  fireEvent.click(more);
  expect(sheet.getByText('No limit')).toBeVisible();
  expect(more).toBeDisabled();
  fireEvent.click(sheet.getByRole('button', { name: 'Fewer' }));
  expect(sheet.getByText('20')).toBeVisible();
});

it('shows a player no limits until the player becomes a maker', () => {
  renderPeople();
  fireEvent.click(screen.getByRole('button', { name: /^Kim/ }));
  const sheet = within(screen.getByRole('dialog', { name: 'Kim' }));
  expect(sheet.queryByRole('region', { name: 'Limits' })).toBeNull();
  fireEvent.click(sheet.getByRole('button', { name: 'Maker' }));
  expect(sheet.getByRole('region', { name: 'Limits' })).toBeVisible();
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
  fireEvent.click(screen.getByRole('button', { name: /^Casey/ }));
  const sheet = screen.getByRole('dialog', { name: 'Casey' });
  const saveButton = within(sheet).getByRole('button', { name: 'Save' });
  await act(async () => rejectResend(new Error('Mail unavailable')));

  await waitFor(() => expect(saveButton).toBeEnabled());
  expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.keyDown(sheet, { key: 'Escape' });
  expect(screen.getByRole('alert')).toHaveTextContent('Invite to pending@example.test could not be sent. Try again.');
});

it('shows a failed role change only for the user whose change failed', async () => {
  vi.mocked(adminRequest).mockRejectedValueOnce(new Error('Role update unavailable'));
  renderPeople();

  fireEvent.click(screen.getByRole('button', { name: /^Casey/ }));
  const casey = screen.getByRole('dialog', { name: 'Casey' });
  fireEvent.click(within(casey).getByRole('button', { name: 'Player' }));
  fireEvent.click(within(casey).getByRole('button', { name: 'Save' }));
  expect(await within(casey).findByRole('alert')).toHaveTextContent('Change could not be saved. Try again.');
  fireEvent.keyDown(casey, { key: 'Escape' });

  fireEvent.click(screen.getByRole('button', { name: /^Kim/ }));
  const kim = screen.getByRole('dialog', { name: 'Kim' });
  expect(within(kim).queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.keyDown(kim, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: 'Invite someone' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('returns keyboard focus to the member after canceling removal', () => {
  renderPeople();

  const member = screen.getByRole('button', { name: /^Casey/ });
  member.focus();
  fireEvent.click(member);
  const sheet = screen.getByRole('dialog', { name: 'Casey' });
  const remove = within(sheet).getByRole('button', { name: 'Remove' });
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
  expect(within(dialog).getByRole('textbox', { name: 'Email' })).toHaveFocus();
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
  expect(sheet.getByRole('button', { name: 'Remove' })).toBeVisible();
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { adminRequest } from './api';
import { Users } from './Users';

type Person = {
  email: string;
  name?: string;
  role: string;
  lastSignInAt: string | null;
  weeklyBudget?: { newGames: number | null };
};
type Account = { userId: string; email: string; dailyMicroUsd: number; remainingMicroUsd: number };
const signedIn = '2026-12-12T01:00:00Z';
const people = (): Person[] => [
  { email: 'admin@example.test', name: 'Admin', role: 'admin', lastSignInAt: signedIn },
  { email: 'casey@example.test', name: 'Casey', role: 'maker', lastSignInAt: signedIn, weeklyBudget: { newGames: 19 } },
  { email: 'kim@example.test', name: 'Kim', role: 'player', lastSignInAt: signedIn },
  { email: 'pending@example.test', role: 'player', lastSignInAt: null },
];
const accounts = (): Account[] => [
  { userId: 'u1', email: 'admin@example.test', dailyMicroUsd: 20_000_000, remainingMicroUsd: 20_000_000 },
  { userId: 'u2', email: 'Casey@example.test', dailyMicroUsd: 10_000_000, remainingMicroUsd: 3_500_000 },
];
/** What the server has saved. `accounts` is missing until it has loaded. */
const saved = vi.hoisted(() => ({}) as { users: unknown[]; accounts?: unknown[]; failed?: boolean });

vi.mock('./api', () => ({
  adminKeys: { users: () => ['users'], settings: () => ['settings'], budget: () => ['budget'] },
  adminRequest: vi.fn(),
  invalidateAdmin: vi.fn(),
  useAdminMe: () => ({
    data: { platformRole: 'admin', capability: 'creator', user: { email: 'admin@example.test' } },
  }),
  useAllowedUsers: () => ({ data: { users: saved.users }, isError: saved.failed }),
  useAdminBudget: () => ({ data: saved.accounts && { accounts: saved.accounts }, isError: saved.failed }),
}));

beforeEach(() => {
  saved.users = people();
  saved.accounts = accounts();
  saved.failed = false;
});

afterEach(() => {
  cleanup();
  vi.mocked(adminRequest).mockReset();
  vi.unstubAllGlobals();
});

function renderPeople() {
  const client = new QueryClient();
  const page = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Users />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(page());
  /** The list and the budget as read again. */
  return { refresh: () => rerender(page()) };
}
const openPerson = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
  return within(screen.getByRole('dialog', { name }));
};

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

it('takes a role back after a save that failed halfway', async () => {
  vi.mocked(adminRequest).mockImplementation(async (path) => {
    if (path.endsWith('/weekly-budget')) throw new Error('qa_energy_probe_active');
    saved.users = people().map((each) => (each.name === 'Casey' ? { ...each, role: 'admin' } : each));
  });
  renderPeople();
  const sheet = openPerson('Casey');
  fireEvent.click(sheet.getByRole('button', { name: 'Admin' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Fewer' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  expect(await sheet.findByRole('alert')).toBeVisible();

  vi.mocked(adminRequest).mockReset().mockResolvedValue({});
  fireEvent.click(sheet.getByRole('button', { name: 'Maker' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(adminRequest).toHaveBeenCalledWith('/admin/users/casey%40example.test', {
    method: 'PATCH',
    json: { role: 'maker' },
  });
});

it('lets admins set their own limits, but not their role', async () => {
  vi.mocked(adminRequest).mockResolvedValue({});
  renderPeople();
  const sheet = openPerson('Admin');
  expect(sheet.queryByRole('group', { name: 'Role' })).toBeNull();
  expect(sheet.queryByRole('button', { name: 'Remove' })).toBeNull();
  fireEvent.click(sheet.getByRole('button', { name: 'Fewer' }));
  fireEvent.change(sheet.getByRole('textbox', { name: 'Most in a day' }), { target: { value: '30' } });
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(vi.mocked(adminRequest).mock.calls).toEqual([
    ['/admin/users/admin%40example.test/weekly-budget', { method: 'PUT', json: { newGames: 20 } }],
    ['/admin/allowances/u1', { method: 'PUT', json: { dailyMicroUsd: 30_000_000 } }],
  ]);
});

it('fills in the most in a day when it loads after the sheet opened', () => {
  delete saved.accounts;
  const { refresh } = renderPeople();
  const sheet = openPerson('Casey');
  saved.accounts = accounts();
  refresh();
  expect(sheet.getByRole('textbox', { name: 'Most in a day' })).toHaveValue('$10');
  expect(sheet.getByRole('button', { name: 'Save' })).toBeEnabled();
});

it('leaves a most in a day that another admin changed meanwhile', async () => {
  vi.mocked(adminRequest).mockResolvedValue({});
  const { refresh } = renderPeople();
  const sheet = openPerson('Casey');
  saved.accounts = accounts().map((each) => ({ ...each, dailyMicroUsd: 15_000_000 }));
  refresh();
  expect(sheet.getByRole('textbox', { name: 'Most in a day' })).toHaveValue('$15');
  fireEvent.click(sheet.getByRole('button', { name: 'Admin' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(vi.mocked(adminRequest).mock.calls).toEqual([
    ['/admin/users/casey%40example.test', { method: 'PATCH', json: { role: 'admin' } }],
  ]);
});

it('saves the games a week that a new role is shown with', async () => {
  vi.mocked(adminRequest).mockResolvedValue({});
  saved.users = people().map((each) => (each.name === 'Casey' ? { ...each, weeklyBudget: { newGames: 2 } } : each));
  saved.users.push({ ...people()[0], email: 'ari@example.test', name: 'Ari', weeklyBudget: { newGames: null } });
  renderPeople();
  for (const [name, role, shown] of [
    ['Casey', 'Admin', 'No limit'],
    ['Ari', 'Maker', '2'],
  ] as const) {
    const sheet = openPerson(name);
    fireEvent.click(sheet.getByRole('button', { name: role }));
    expect(sheet.getByText(shown)).toBeVisible();
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
  expect(vi.mocked(adminRequest).mock.calls.map(([path, init]) => [path, init?.json])).toEqual([
    ['/admin/users/casey%40example.test', { role: 'admin' }],
    ['/admin/users/casey%40example.test/weekly-budget', { newGames: null }],
    ['/admin/users/ari%40example.test', { role: 'maker' }],
    ['/admin/users/ari%40example.test/weekly-budget', { newGames: 2 }],
  ]);
});

it('keeps the sheet and what was changed in it when reading the list again fails', () => {
  const { refresh } = renderPeople();
  const sheet = openPerson('Casey');
  fireEvent.click(sheet.getByRole('button', { name: 'More' }));
  saved.failed = true;
  refresh();
  expect(sheet.getByText('20')).toBeVisible();
});

it('says so when the most in a day could not be loaded', () => {
  delete saved.accounts;
  saved.failed = true;
  renderPeople();
  expect(openPerson('Casey').getByRole('alert')).toHaveTextContent('Couldn’t load the most in a day.');
});

it('stays open until the save is through, so a failure is seen', async () => {
  let fail!: (error: Error) => void;
  vi.mocked(adminRequest).mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
  renderPeople();
  const sheet = openPerson('Casey');
  fireEvent.click(sheet.getByRole('button', { name: 'Player' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sheet.getByRole('button', { name: 'Close' })).toBeDisabled());
  fireEvent.keyDown(screen.getByRole('dialog', { name: 'Casey' }), { key: 'Escape' });
  await act(async () => fail(new Error('offline')));
  expect(await sheet.findByRole('alert')).toBeVisible();
  fireEvent.click(sheet.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps a saved limit above twenty and counts on from it', () => {
  saved.users = people().map((each) => (each.name === 'Casey' ? { ...each, weeklyBudget: { newGames: 50 } } : each));
  renderPeople();
  const sheet = openPerson('Casey');
  fireEvent.click(sheet.getByRole('button', { name: 'More' }));
  expect(sheet.getByText('51')).toBeVisible();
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

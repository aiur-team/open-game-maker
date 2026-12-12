import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { AdminLayout } from './AdminLayout';
import { adminRequest } from './api';
import { route } from './route';

const directory = vi.hoisted(() => ({ failed: false }));

vi.mock('./api', () => ({
  adminRequest: vi.fn(),
  useAdminMe: () => ({
    isPending: false,
    isError: false,
    data: { platformRole: 'admin', capability: 'creator', user: { email: 'admin@example.test' } },
  }),
  useAllowedUsers: () => ({
    isError: directory.failed,
    data: {
      users: [
        { email: 'admin@example.test', name: 'Admin', role: 'admin', lastSignInAt: '2026-12-12T00:00:00Z' },
        { email: 'casey@example.test', name: 'Casey', role: 'maker', lastSignInAt: '2026-12-12T01:00:00Z' },
        { email: 'pending@example.test', role: 'player', lastSignInAt: null },
      ],
    },
  }),
  useAdminBudget: () => ({}),
  useAdminBuilds: () => ({ isPending: true }),
  useAdminSettings: () => ({ isPending: true }),
}));
vi.mock('./test-state', () => ({ registerAdminTestApi: () => undefined }));

afterEach(() => {
  cleanup();
  directory.failed = false;
  vi.unstubAllGlobals();
});

function renderAdmin(path = '/admin') {
  const router = createMemoryRouter([route], { initialEntries: [path] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

it('shows sign-in again when an admin action needs fresh proof', () => {
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <AdminLayout />
    </MemoryRouter>,
  );
  act(() => window.dispatchEvent(new Event('ogm:fresh-sign-in-required')));
  expect(screen.getByText('Sign in again')).toBeTruthy();
});

it('restores People when navigating back from a compact invite', async () => {
  const router = renderAdmin();

  expect(screen.getByRole('list', { name: 'Members' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Invite user' }));
  expect(await screen.findByRole('heading', { name: 'Invite' })).toBeVisible();
  await act(() => router.navigate(-1));

  expect(screen.getByRole('heading', { name: 'Admin' })).toBeVisible();
  expect(screen.getByRole('list', { name: 'Members' })).toBeVisible();
  expect(screen.queryByRole('textbox', { name: 'Email' })).not.toBeInTheDocument();
});

it('preserves the People role draft and focus across the desktop breakpoint', () => {
  const viewport = new EventTarget();
  let desktop = true;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 1280px') && desktop,
    addEventListener: viewport.addEventListener.bind(viewport),
    removeEventListener: viewport.removeEventListener.bind(viewport),
  }));
  renderAdmin();

  const member = screen.getByRole('button', { name: 'Casey Maker' });
  member.focus();
  fireEvent.click(member);
  const player = () => within(screen.getByRole('dialog', { name: 'Casey' })).getByRole('button', { name: 'Player' });
  fireEvent.click(player());

  for (const next of [false, true]) {
    act(() => {
      desktop = next;
      viewport.dispatchEvent(new Event('change'));
    });
    expect(player()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('dialog', { name: 'Casey' })).toContainElement(document.activeElement as HTMLElement);
  }

  fireEvent.keyDown(screen.getByRole('dialog', { name: 'Casey' }), { key: 'Escape' });
  expect(member).toHaveFocus();
});

it('keeps compact Admin navigation available when the People directory fails', () => {
  directory.failed = true;
  const router = renderAdmin();

  fireEvent.click(screen.getByRole('button', { name: 'Work' }));

  expect(router.state.location.pathname).toBe('/admin/builds');
});

it('keeps a failed People resend out of another member’s role dialog', async () => {
  let rejectResend!: (error: Error) => void;
  vi.mocked(adminRequest).mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectResend = reject;
      }),
  );
  renderAdmin();

  const resend = within(screen.getByRole('list', { name: 'Invited' })).getByRole('button', { name: 'Resend' });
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

it('keeps a delayed invite failure out of another member’s role dialog', async () => {
  let rejectInvite!: (error: Error) => void;
  vi.mocked(adminRequest).mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectInvite = reject;
      }),
  );
  renderAdmin('/admin/users');

  fireEvent.click(screen.getByRole('button', { name: 'Invite user' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'new@example.test' } });
  const send = screen.getByRole('button', { name: 'Send invite' });
  fireEvent.click(send);
  await waitFor(() => expect(send).toBeDisabled());
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: 'Casey Maker' }));
  const sheet = screen.getByRole('dialog', { name: 'Casey' });
  await act(async () => rejectInvite(new Error('Mail unavailable')));

  await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Done' })).toBeEnabled());
  expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.keyDown(sheet, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: 'Invite user' }));
  expect(screen.getByRole('alert')).toHaveTextContent('User could not be added. Try again.');
  expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue('new@example.test');
});

it('shows a failed role change only for the user whose change failed', async () => {
  vi.mocked(adminRequest).mockRejectedValueOnce(new Error('Role update unavailable'));
  renderAdmin('/admin/users');

  fireEvent.click(screen.getByRole('button', { name: 'Casey Maker' }));
  const casey = screen.getByRole('dialog', { name: 'Casey' });
  fireEvent.click(within(casey).getByRole('button', { name: 'Player' }));
  fireEvent.click(within(casey).getByRole('button', { name: 'Done' }));
  expect(await within(casey).findByRole('alert')).toHaveTextContent('Change could not be saved. Try again.');
  fireEvent.keyDown(casey, { key: 'Escape' });

  fireEvent.click(screen.getByRole('button', { name: 'Admin Admin' }));
  const admin = screen.getByRole('dialog', { name: 'Admin' });
  expect(within(admin).queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.keyDown(admin, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: 'Invite user' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('returns keyboard focus to the member after canceling removal', () => {
  renderAdmin();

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

it('returns focus to the portrait invite after canceling removal across rotation', () => {
  const orientation = new EventTarget();
  let landscape = false;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('orientation: landscape') && landscape,
    addEventListener: orientation.addEventListener.bind(orientation),
    removeEventListener: orientation.removeEventListener.bind(orientation),
  }));
  const rotate = (toLandscape: boolean) => {
    act(() => {
      landscape = toLandscape;
      orientation.dispatchEvent(new Event('change'));
    });
  };
  renderAdmin('/admin/users');

  fireEvent.click(screen.getByRole('button', { name: 'Invite user' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'new@example.test' } });
  rotate(true);
  const member = screen.getByRole('button', { name: 'Casey Maker' });
  member.focus();
  fireEvent.click(member);
  rotate(false);

  const sheet = screen.getByRole('dialog', { name: 'Casey' });
  const remove = within(sheet).getByRole('button', { name: 'Remove user' });
  remove.focus();
  fireEvent.click(remove);
  const confirm = screen.getByRole('alertdialog', { name: 'Remove user?' });
  const cancel = within(confirm).getByRole('button', { name: 'Cancel' });
  expect(cancel).toHaveFocus();
  expect(member).not.toBeInTheDocument();
  fireEvent.keyDown(cancel, { key: 'Escape' });

  expect(confirm).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue('new@example.test');
  expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
});

import { destroy, init } from '@noriginmedia/norigin-spatial-navigation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, Link, MemoryRouter, Route, RouterProvider, Routes } from 'react-router';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { startGamepadPoller } from '../../lib/input';
import { AdminLayout } from './AdminLayout';
import { AdminMoreLinks } from './AdminSections';
import { adminRequest } from './api';
import { loadScreens } from '../../test/load-screens';
import { route } from './route';

beforeAll(() => loadScreens(route));

const directory = vi.hoisted(() => ({ failed: false }));

const access = vi.hoisted(() => ({ error: undefined as Error | undefined }));

vi.mock('./costs/useCosts', () => ({ useAdminCosts: () => ({ isPending: false, isError: false, data: null }) }));
vi.mock('./api', () => ({
  adminRequest: vi.fn(),
  useAdminMe: (() => {
    const data = { platformRole: 'admin', capability: 'creator', user: { email: 'admin@example.test' } };
    return () => ({
      isPending: false,
      isError: Boolean(access.error),
      isRefetchError: Boolean(access.error),
      error: access.error,
      data,
    });
  })(),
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
  useAdminUnopenedMailCount: () => ({ data: 2, isError: false }),
  useIntake: () => ({ isPending: true }),
}));
vi.mock('./AdminImport', () => ({ AdminImport: () => <h1>Import a game</h1> }));
vi.mock('./AdminMail', () => ({ AdminMail: () => <h1>Outbox</h1> }));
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

it('keeps an import draft during a temporary role check failure and hides it after a denial', () => {
  function importRoute() {
    return (
      <MemoryRouter initialEntries={['/admin/import']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="import" element={<input aria-label="Title" />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
  }

  const { rerender } = render(importRoute());
  const title = screen.getByRole('textbox', { name: 'Title' });
  fireEvent.change(title, { target: { value: 'Draft title' } });
  title.focus();

  try {
    access.error = new ApiError(503, {});
    rerender(importRoute());
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Draft title');
    expect(title).toHaveFocus();

    access.error = new ApiError(403, {});
    rerender(importRoute());
    expect(screen.getByText('Not allowed')).toBeVisible();
    expect(title).not.toBeInTheDocument();

    access.error = new Error('Request timed out');
    rerender(importRoute());
    expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument();

    access.error = undefined;
    rerender(importRoute());
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('');
  } finally {
    access.error = undefined;
  }
});

it('lets an open outbox navigate between its list and detail during a temporary role check failure', () => {
  function mailRoute() {
    return (
      <MemoryRouter initialEntries={['/admin/mail']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route
              path="mail"
              element={
                <>
                  <Link to="/admin/mail/m_1">Read message</Link>
                  <Link to="/admin/import">Import a game</Link>
                </>
              }
            />
            <Route path="mail/:messageId" element={<Link to="/admin/mail">Back to outbox</Link>} />
            <Route path="import" element={<h1>Import form</h1>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
  }

  const { rerender } = render(mailRoute());

  try {
    access.error = new ApiError(503, {});
    rerender(mailRoute());
    fireEvent.click(screen.getByRole('link', { name: 'Read message' }));
    fireEvent.click(screen.getByRole('link', { name: 'Back to outbox' }));
    expect(screen.getByRole('link', { name: 'Read message' })).toBeVisible();

    fireEvent.click(screen.getByRole('link', { name: 'Import a game' }));
    expect(screen.getByText('Not allowed')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Import form' })).not.toBeInTheDocument();
  } finally {
    access.error = undefined;
  }
});

it('links to mail and repository imports below All agents on People', async () => {
  const router = renderAdmin();
  const tools = screen.getByRole('navigation', { name: 'Admin tools' });
  expect(Array.from(tools.querySelectorAll('a'), (link) => link.getAttribute('href'))).toEqual([
    '/all/activity',
    '/admin/mail',
    '/admin/import',
  ]);
  expect(screen.getAllByRole('link', { name: 'All agents' })).toHaveLength(1);
  expect(screen.getByRole('link', { name: 'Mail, 2 unopened' })).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Import a game' }));
  expect(router.state.location.pathname).toBe('/admin/import');
  expect(await screen.findByRole('heading', { name: 'Import a game' })).toBeVisible();
});

it.each([
  ['/admin', 'People'],
  ['/admin/budgets', 'Resources'],
  ['/admin/energy', 'Resources'],
  ['/admin/builds', 'Work'],
  ['/admin/intake', 'Intake'],
])('shows the same four tabs on a computer at %s', (path, tab) => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const router = renderAdmin(path);
  const tabs = within(screen.getByRole('group', { name: 'Admin sections' })).getAllByRole('button');
  expect(tabs.map((button) => button.textContent)).toEqual(['People', 'Resources', 'Work', 'Intake']);
  expect(tabs.filter((button) => button.getAttribute('aria-pressed') === 'true')).toEqual([
    screen.getByRole('button', { name: tab }),
  ]);
  fireEvent.click(screen.getByRole('button', { name: tab === 'People' ? 'Work' : 'People' }));
  expect(router.state.location.pathname).toBe(tab === 'People' ? '/admin/builds' : '/admin');
});

it('keeps the pages without a tab one press away on Work', () => {
  render(
    <MemoryRouter>
      <AdminMoreLinks />
    </MemoryRouter>,
  );
  const links = within(screen.getByRole('navigation', { name: 'More admin pages' })).getAllByRole('link');
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    '/admin/invites',
    '/admin/resources',
    '/admin/energy',
    '/admin/ui',
  ]);
});

it('moves controller focus into Admin tools and activates the focused link', async () => {
  renderAdmin();

  let frame: FrameRequestCallback;
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  const pad = { index: 0, axes: [0, 0], buttons };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  init({ shouldFocusDOMNode: true });
  const stop = startGamepadPoller();

  try {
    buttons[13]!.pressed = true;
    act(() => frame(0));
    expect(screen.getByRole('link', { name: 'All agents' })).toHaveFocus();

    act(() => frame(410));
    expect(screen.getByRole('link', { name: 'Mail, 2 unopened' })).toHaveFocus();

    buttons[13]!.pressed = false;
    buttons[0]!.pressed = true;
    act(() => frame(420));
    expect(await screen.findByRole('heading', { name: 'Outbox' })).toBeVisible();
  } finally {
    stop();
    destroy();
    vi.unstubAllGlobals();
  }
});

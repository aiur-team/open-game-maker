import { act, fireEvent, render, screen } from '@testing-library/react';
import { destroy, init } from '@noriginmedia/norigin-spatial-navigation';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { expect, it, vi } from 'vitest';

import { startGamepadPoller } from '../../lib/input';
import { ApiError } from '../../lib/api/client';
import { AdminLayout } from './AdminLayout';

const access = vi.hoisted(() => ({ error: undefined as Error | undefined }));

vi.mock('./api', () => ({
  useAdminMe: (() => {
    const data = { platformRole: 'admin', capability: 'creator' };
    return () => ({
      isPending: false,
      isError: Boolean(access.error),
      isRefetchError: Boolean(access.error),
      error: access.error,
      data,
    });
  })(),
  useAdminUnopenedMailCount: () => ({ data: 2, isError: false }),
}));
vi.mock('./test-state', () => ({ registerAdminTestApi: () => undefined }));

it('shows sign-in again when an admin action needs fresh proof', () => {
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <AdminLayout />
    </MemoryRouter>,
  );
  act(() => window.dispatchEvent(new Event('ogm:fresh-sign-in-required')));
  expect(screen.getByText('Sign in again')).toBeTruthy();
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

it('links to mail and repository imports below All agents', () => {
  render(
    <MemoryRouter initialEntries={['/admin']}>
      <AdminLayout />
    </MemoryRouter>,
  );
  const tools = screen.getByRole('navigation', { name: 'Admin tools' });
  expect(Array.from(tools.querySelectorAll('a'), (link) => link.getAttribute('href'))).toEqual([
    '/admin/builds',
    '/admin/mail',
    '/admin/import',
  ]);
  expect(screen.getByRole('link', { name: 'Mail, 2 unopened' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Import a game' })).toBeVisible();
});

it('moves controller focus into Admin tools and activates the focused link', () => {
  render(
    <MemoryRouter initialEntries={['/admin']}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />} />
        <Route path="/admin/mail" element={<h1>Outbox</h1>} />
      </Routes>
    </MemoryRouter>,
  );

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
    expect(screen.getByRole('heading', { name: 'Outbox' })).toBeVisible();
  } finally {
    stop();
    destroy();
    vi.unstubAllGlobals();
  }
});

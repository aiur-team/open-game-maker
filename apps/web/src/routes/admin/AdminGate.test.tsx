import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { AdminGate } from './AdminGate';

const access = vi.hoisted(() => ({ error: undefined as Error | undefined }));
vi.mock('./api', () => ({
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
}));
vi.mock('./test-state', () => ({ registerAdminTestApi: () => undefined }));

afterEach(cleanup);

it('shows sign-in again when an admin action needs fresh proof', () => {
  render(
    <MemoryRouter initialEntries={['/settings/people']}>
      <AdminGate />
    </MemoryRouter>,
  );
  act(() => window.dispatchEvent(new Event('ogm:fresh-sign-in-required')));
  expect(screen.getByText('Sign in again')).toBeTruthy();
});

it('keeps an import draft during a temporary role check failure and hides it after a denial', () => {
  function importRoute() {
    return (
      <MemoryRouter initialEntries={['/settings/tools/import']}>
        <Routes>
          <Route path="/settings/tools" element={<AdminGate />}>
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
      <MemoryRouter initialEntries={['/settings/tools/mail']}>
        <Routes>
          <Route path="/settings/tools" element={<AdminGate />}>
            <Route
              path="mail"
              element={
                <>
                  <Link to="/settings/tools/mail/m_1">Read message</Link>
                  <Link to="/settings/tools/import">Import a game</Link>
                </>
              }
            />
            <Route path="mail/:messageId" element={<Link to="/settings/tools/mail">Back to outbox</Link>} />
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

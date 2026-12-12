import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';

import { AdminLayout } from './AdminLayout';
import { AdminResourcesRoute } from './AdminResourcesRoute';

vi.mock('./api', () => ({
  useAdminMe: () => ({ isPending: false, isError: false, data: { platformRole: 'admin', capability: 'creator' } }),
}));
vi.mock('./test-state', () => ({ registerAdminTestApi: () => undefined }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
vi.mock('../../lib/api/client', () => ({
  api: () => Promise.reject(new Error('Resources unavailable')),
  ApiError: class extends Error {},
}));

it('shows sign-in again when an admin action needs fresh proof', () => {
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <AdminLayout />
    </MemoryRouter>,
  );
  act(() => window.dispatchEvent(new Event('ogm:fresh-sign-in-required')));
  expect(screen.getByText('Sign in again')).toBeTruthy();
});

it('returns to the Admin Resources opener and preserves the prior browser history', async () => {
  const router = createMemoryRouter(
    [
      {
        path: '/admin',
        element: <AdminLayout />,
        children: [
          { index: true, element: <h2>Oversight</h2> },
          { path: 'budgets', element: <h2>Budget settings</h2> },
          { path: 'energy', element: <AdminResourcesRoute /> },
        ],
      },
    ],
    { initialEntries: ['/admin', '/admin/budgets?tab=limits'] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  fireEvent.click(screen.getByRole('link', { name: 'Resources' }));
  expect(router.state.location.pathname).toBe('/admin/energy');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(router.state.location).toMatchObject({ pathname: '/admin/budgets', search: '?tab=limits' });
  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe('/admin');
});

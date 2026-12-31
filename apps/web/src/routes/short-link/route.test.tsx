import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { api, ApiError } from '../../lib/api/client';
import { route } from './route';

vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));

function Location() {
  const location = useLocation();
  return <output>{`${location.pathname}${location.search}`}</output>;
}

function open(entry: string) {
  const router = createMemoryRouter([route, { path: '*', element: <Location /> }], { initialEntries: [entry] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}
afterEach(cleanup);

it('opens the page behind the code', async () => {
  vi.mocked(api).mockResolvedValue({ path: '/g/g_1?build=build_1&snapshot=snap_1' });
  open('/s/12bc34');
  expect(await screen.findByText('/g/g_1?build=build_1&snapshot=snap_1')).toBeVisible();
  expect(api).toHaveBeenCalledWith('/short-links/12bc34');
});

it('says so when nothing is behind it', async () => {
  vi.mocked(api).mockRejectedValue(new ApiError(404, { error: 'link_not_found' }));
  open('/s/00bb00');
  expect(await screen.findByText(/This link doesn’t point at a game/)).toBeVisible();
});

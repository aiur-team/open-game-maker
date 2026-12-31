import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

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
  const router = createMemoryRouter([route, { path: '/g/:gameId', element: <Location /> }], {
    initialEntries: [entry],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === '/games/resolve/blobs/builds/12bc34') return { gameId: 'g_blobs', buildId: 'build_one' };
    throw new ApiError(404, { error: 'build_not_found' });
  });
});
afterEach(cleanup);

it.each([
  ['/blobs/build/12bc34', '/g/g_blobs?build=build_one'],
  ['/blobs/build/12bc34?scenario=yard', '/g/g_blobs?build=build_one&scenario=yard'],
  // The code names the build, and nothing beside it does.
  ['/blobs/build/12bc34?build=build_two', '/g/g_blobs?build=build_one'],
])('opens %s as %s', async (link, target) => {
  open(link);
  expect(await screen.findByText(target)).toBeVisible();
});

it('says so when no build has the code', async () => {
  open('/blobs/build/00bb00');
  expect(await screen.findByText(/This link doesn’t point at a game/)).toBeVisible();
});

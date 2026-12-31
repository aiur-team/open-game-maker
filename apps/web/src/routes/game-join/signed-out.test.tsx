import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';

import { collectScreenRoutes } from '../../app/router';
import { route as gameLink } from '../game-link/route';
import { route } from './route';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null, isPending: false }) }));

it.each([
  ['/castle-game/join/12bc34?test', '/castle-game/join/12bc34?test='],
  ['/castle-game/play?test', '/castle-game/play'],
])('sends somebody without an account from %s to sign in and back', async (link, back) => {
  const signin = { route: { path: '/signin', element: null, chrome: 'bare', auth: 'none' } } as const;
  const router = createMemoryRouter(collectScreenRoutes({ join: { route }, game: { route: gameLink }, signin }), {
    initialEntries: [link],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/signin'));
  expect(new URLSearchParams(router.state.location.search).get('next')).toBe(back);
});

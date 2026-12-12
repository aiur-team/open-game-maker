import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { signOut } from '../../lib/api/auth';
import { api, ApiError } from '../../lib/api/client';
import { route } from './route';

const session = vi.hoisted(() => ({ userId: 'paired-user' }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: session.userId } }, isPending: false }),
}));
vi.mock('../../lib/api/auth', () => ({ signOut: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../app/StudioChrome', () => ({ StudioBackdrop: () => null }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));

function open(entry: string) {
  const router = createMemoryRouter(
    [
      { path: route.path, element: route.element },
      { path: '/all', element: <h1>Games</h1> },
      { path: '/signin', element: <h1>Sign in</h1> },
    ],
    { initialEntries: [entry] },
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(signOut).mockClear();
  session.userId = 'paired-user';
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('opens the game when a legacy short link at /s resolves', async () => {
  vi.mocked(api).mockResolvedValue({ game: { id: 'g_legacy', slug: 'renamed' } });
  const router = open('/s');

  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(api).toHaveBeenCalledWith('/games/resolve/s');
  expect(router.state.location.search).toBe('?spotlight=g_legacy');
});

it('keeps expired sign-in callbacks on the score scan prompt', async () => {
  open('/s?pending=');

  expect(await screen.findByText('Scan the score QR on your handheld.')).toBeVisible();
  expect(api).not.toHaveBeenCalled();
});

it('retains the scanned score through signing out from the wrong account', async () => {
  session.userId = 'other-user';
  vi.mocked(api).mockRejectedValue(new ApiError(404, { error: 'device_not_found' }));
  const router = open('/s#signed-score');

  fireEvent.click(await screen.findByRole('button', { name: 'Switch account' }));
  expect(signOut).toHaveBeenCalledOnce();
  const destination = vi.mocked(signOut).mock.calls[0]![0]!;
  expect(destination).toMatch(/^\/signin\?/);
  const next = new URL(destination, 'https://ogm.example').searchParams.get('next');
  expect(next).toMatch(/^\/s\?pending=[0-9a-f-]{36}$/);
  expect(destination).not.toContain('signed-score');

  session.userId = 'paired-user';
  vi.mocked(api).mockResolvedValue({
    results: [{ status: 'accepted' }],
    score: { gameTitle: 'Blobs', value: 42, at: '2026-12-12T08:12:00.000Z' },
    device: { name: 'Miyoo' },
  });
  await act(() => router.navigate(next!));
  expect(await screen.findByRole('button', { name: 'Claim' })).toBeVisible();
  await waitFor(() => expect(router.state.location.hash).toBe('#signed-score'));
});

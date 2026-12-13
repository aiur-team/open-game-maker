import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api, ApiError } from '../../lib/api/client';
import { route } from './route';

const session = vi.hoisted(() => ({ userId: 'paired-user' as string | null }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: session.userId ? { user: { id: session.userId } } : null, isPending: false }),
}));
vi.mock('../../app/StudioChrome', () => ({ StudioBackdrop: () => null }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));

function open(entry: string, queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const router = createMemoryRouter(
    [
      { path: route.path, element: route.element },
      { path: '/all', element: <h1>Games</h1> },
      { path: '/signin', element: <h1>Sign in</h1> },
    ],
    { initialEntries: [entry] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  session.userId = 'paired-user';
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('opens the game when a legacy short link at /s resolves', async () => {
  vi.mocked(api).mockResolvedValue({ game: { id: 'g_legacy', slug: 'renamed' } });
  const router = open('/s');

  expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  expect(api).toHaveBeenCalledWith('/games/resolve/s');
  expect(router.state.location.search).toBe('?spotlight=g_legacy');
});

it('signs in a visitor following the legacy short link to a coming-soon game', async () => {
  session.userId = null;
  vi.mocked(api).mockRejectedValue(new ApiError(403, { error: 'coming_soon' }));
  const router = open('/s');

  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(new URLSearchParams(router.state.location.search).get('next')).toBe('/s');
});

it('shows the game denial for a signed-in visitor following the legacy short link', async () => {
  vi.mocked(api).mockRejectedValue(new ApiError(403, { error: 'coming_soon' }));
  open('/s');

  expect(await screen.findByText('Coming Soon')).toBeVisible();
});

it('keeps expired sign-in callbacks on the score scan prompt', async () => {
  open('/s?pending=');

  expect(await screen.findByText('Scan the score QR on your handheld.')).toBeVisible();
  expect(api).not.toHaveBeenCalled();
});

const preview = {
  results: [{ status: 'accepted', id: 'record-1' }],
  score: { gameId: 'g_blobs', gameTitle: 'Blobs', value: 42, at: '2026-12-12T08:12:00.000Z' },
  device: { name: 'Miyoo' },
};

it('lets the phone retry after a preview request stalls', async () => {
  vi.useFakeTimers();
  vi.mocked(api)
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValueOnce(preview);
  open('/s#signed-score');

  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(vi.mocked(api).mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

  vi.useRealTimers();
  expect(await screen.findByRole('button', { name: 'Claim' })).toBeVisible();
});

it('refreshes the paired account’s library best after saving a score', async () => {
  vi.mocked(api).mockResolvedValue(preview);
  const queryClient = new QueryClient();
  const key = ['games', 'paired-user', 'creator'];
  queryClient.setQueryData(key, [{ id: 'g_blobs', bestScore: { value: 10 } }]);
  open('/s#signed-score', queryClient);

  fireEvent.click(await screen.findByRole('button', { name: 'Claim' }));

  expect(await screen.findByRole('link', { name: 'Scores' })).toBeVisible();
  expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
});

it('retains the scanned score through signing out from the wrong account', async () => {
  const replace = vi.fn<(destination: string) => void>();
  vi.stubGlobal('location', { ...window.location, replace });
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ success: true }));
  vi.stubGlobal('fetch', fetch);
  session.userId = 'other-user';
  vi.mocked(api).mockRejectedValue(new ApiError(404, { error: 'device_not_found' }));
  const router = open('/s#signed-score');

  fireEvent.click(await screen.findByRole('button', { name: 'Switch account' }));
  await waitFor(() => expect(replace).toHaveBeenCalledOnce());
  const [request, init] = fetch.mock.calls[0]!;
  expect(new URL(String(request)).pathname).toBe('/auth/sign-out');
  expect(init?.method).toBe('POST');
  const destination = replace.mock.calls[0]![0];
  expect(destination).toMatch(/^\/signin\?/);
  const params = new URL(destination, 'https://ogm.example').searchParams;
  expect(params.get('switch-account')).toBe('1');
  const next = params.get('next');
  expect(next).toMatch(/^\/s\?pending=[0-9a-f-]{36}$/);
  expect(destination).not.toContain('signed-score');

  session.userId = 'paired-user';
  vi.mocked(api).mockResolvedValue(preview);
  await act(() => router.navigate(next!));
  expect(await screen.findByRole('button', { name: 'Claim' })).toBeVisible();
  await waitFor(() => expect(router.state.location.hash).toBe('#signed-score'));
});

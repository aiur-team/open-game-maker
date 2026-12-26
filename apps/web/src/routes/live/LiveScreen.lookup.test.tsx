import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, it, vi } from 'vitest';

import { frameHarness } from '../game/PlatformHud.test-fixture';
import { LiveScreen } from './LiveScreen';

const mounted = vi.hoisted(() => ({ count: 0, frame: {} }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 's1' } }, isPending: false }),
}));
vi.mock('../../features/editor/frame', async (original) => ({
  ...(await original<object>()),
  mountGameFrame: () => {
    mounted.count += 1;
    return mounted.frame;
  },
}));

it('keeps a running preview when a later lookup of its address fails (#3968)', async () => {
  const dispose = vi.fn();
  mounted.frame = { ...frameHarness().frame, dispose };
  let resolveFails = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (!String(url).includes('/live-resolve/'))
        return Response.json({ gameId: 'g1', accessId: 'pv-token', version: 'v1', design: { rev: 0, doc: {} } });
      return resolveFails
        ? Response.json({ error: 'server_error' }, { status: 500 })
        : Response.json({ game: { id: 'g1', owner: false } });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/live/demo/12']}>
        <Routes>
          <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(mounted.count).toBe(1));

  resolveFails = true;
  await act(() => client.refetchQueries({ queryKey: ['live-resolve'] }));
  await waitFor(() =>
    expect(client.getQueryCache().find({ queryKey: ['live-resolve'], exact: false })?.state.status).toBe('error'),
  );

  expect(screen.getByRole('button', { name: 'Menu' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Your games' })).toBeNull();
  expect(dispose).not.toHaveBeenCalled();
});

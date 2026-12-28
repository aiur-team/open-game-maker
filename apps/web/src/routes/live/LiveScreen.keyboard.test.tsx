import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, it, vi } from 'vitest';

import type { MountGameFrameOptions } from '../../features/editor/frame';
import { frameHarness } from '../game/PlatformHud.test-fixture';
import { LiveScreen } from './LiveScreen';

const mounted = vi.hoisted(() => ({ options: undefined as MountGameFrameOptions | undefined, frame: {} }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 's1' } }, isPending: false }),
}));
vi.mock('../../features/editor/frame', async (original) => ({
  ...(await original<object>()),
  mountGameFrame: (options: MountGameFrameOptions) => {
    mounted.options = options;
    return mounted.frame;
  },
}));

it('gives a live build the keyboard once it can be played, and again after its menu (#3978)', async () => {
  const focusGame = vi.fn();
  mounted.frame = { ...frameHarness().frame, dispose: vi.fn(), focusGame };
  const access = { gameId: 'g1', version: 'v1', design: { rev: 0, doc: {} } };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(String(url).includes('/live-resolve/') ? { game: { id: 'g1', owner: false } } : access),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/live/demo/12']}>
        <Routes>
          <Route path="/live/:slug/:ticket" element={<LiveScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(mounted.options).toBeDefined());
  expect(focusGame).not.toHaveBeenCalled();
  act(() => mounted.options!.onState?.({ bridgeState: 'ready', dropped: 0 }));
  expect(focusGame).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  focusGame.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  expect(focusGame).toHaveBeenCalled();
});

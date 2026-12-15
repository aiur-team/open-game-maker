import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MountGameFrameOptions } from '../../features/editor/frame';
import { SliceScreen } from './SliceScreen';

// A review slice plays the reviewed build in its scenario, never the branch head or the title screen (#1281). The
// frame is the host's; these tests check what the page asks of it and that nothing loads before the tap.
const mounts: MountGameFrameOptions[] = [];
vi.mock('../../features/editor/frame', () => ({
  mountGameFrame: (options: MountGameFrameOptions) => {
    mounts.push(options);
    return { dispose: () => undefined };
  },
}));

const requests: string[] = [];
beforeEach(() => {
  mounts.length = 0;
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input));
      if (String(input).includes('/artifacts/access')) return Response.json({ allowed: true });
      return new Response(JSON.stringify({ rev: 3, buildId: 'build_reviewed', doc: { entities: [] } }), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(path: string, onPlay?: () => void) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Link to="/g/g_blobs/play?build=other">Another build</Link>
        <Routes>
          <Route path="/g/:gameId/play" element={<SliceScreen onPlay={onPlay} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SliceScreen', () => {
  it.each(['design', 'grant'] as const)(
    'shows Coming soon for a denied %s request',
    async (stage) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const grant = String(input).includes('/artifacts/access');
          if ((stage === 'grant') !== grant) {
            return Response.json({ rev: 3, buildId: 'build_reviewed', doc: { entities: [] } });
          }
          return Response.json({ error: 'coming_soon' }, { status: 403 });
        }),
      );
      open('/g/g_blobs/play');
      if (stage === 'grant') {
        const play = await screen.findByRole('button', { name: 'Play' });
        await waitFor(() => expect(play).toBeEnabled(), { timeout: 10000 });
        fireEvent.click(play);
      }
      expect(await screen.findByRole('status')).toHaveTextContent('Coming soon');
      expect(mounts).toHaveLength(0);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json({ error: 'server_error' }, { status: 500 })),
      );
      fireEvent.click(screen.getByRole('link', { name: 'Another build' }));
      expect(await screen.findByRole('status')).toHaveTextContent('The game did not load.');
    },
    15000,
  );

  it('hands an unpinned scenario to the host without reading editor design', async () => {
    const onPlay = vi.fn();
    open('/g/g_blobs/play?scenario=endless', onPlay);
    const play = await screen.findByRole('button', { name: 'Play' });
    expect(play).toHaveClass('ogm-glass-orb', 'ogm-tone-go');
    await waitFor(() => expect(play).toBeEnabled());
    fireEvent.click(play);
    expect(onPlay).toHaveBeenCalledOnce();
    expect(mounts).toEqual([]);
    expect(requests).toEqual([]);
  });
  it('plays the linked build in its scenario after one tap', async () => {
    open('/g/g_blobs/play?build=build_reviewed&scenario=endless%2Fwave-3&seed=7');
    const play = await screen.findByRole('button', { name: 'Play' });
    await waitFor(() => expect(play).toBeEnabled());
    expect(mounts).toEqual([]);
    expect(requests.some((url) => url.includes('/games/g_blobs/builds/build_reviewed/design'))).toBe(true);

    fireEvent.click(play);
    await waitFor(() => expect(mounts).toHaveLength(1));
    expect(mounts[0]).toMatchObject({
      gameId: 'g_blobs',
      buildId: 'build_reviewed',
      authenticatedAssets: true,
      mode: 'play',
      params: { scenario: 'endless/wave-3', seed: '7' },
    });
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  });
});

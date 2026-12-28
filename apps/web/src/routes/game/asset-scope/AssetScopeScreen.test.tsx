import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { rawControls } from '../../../test/library-controls';
import { AssetScopeScreen } from './AssetScopeScreen';

afterEach(() => vi.unstubAllGlobals());

const empty = { artists: [], styles: [], packs: [], subpacks: [] };

it('switches scope panes, cycles tiles and saves catalogue IDs', async () => {
  const view = {
    scope: { version: 1, include: empty, exclude: empty },
    artists: [
      { id: 'kaykit', label: 'KayKit', packs: 1, assets: 10 },
      { id: 'kenney', label: 'Kenney', packs: 3, assets: 45 },
    ],
    styles: [
      { id: 'kenney-lowpoly-3d', label: 'Kenney low poly', packs: 2, assets: 35 },
      { id: 'kenney-tiny', label: 'Kenney Tiny', packs: 1, assets: 10 },
    ],
    packs: [
      {
        id: 'kenney-castle-kit',
        title: 'Castle Kit',
        artist: 'kenney',
        styles: ['kenney-lowpoly-3d'],
        subpacks: [{ id: 'kenney-castle-kit/walls', label: 'walls', assets: 4 }],
        assets: 20,
        previews: { thumb: '/api/catalog/assets/kit/media/thumb' },
      },
      {
        id: 'kenney-tiny-dungeon',
        title: 'Tiny Dungeon',
        artist: 'kenney',
        styles: ['kenney-tiny'],
        subpacks: [],
        assets: 10,
        previews: null,
      },
      {
        id: 'kenney-village-kit',
        title: 'Village Kit',
        artist: 'kenney',
        styles: ['kenney-lowpoly-3d'],
        subpacks: [],
        assets: 15,
        previews: { sheet: '/api/catalog/assets/village/media/sheet' },
      },
      {
        id: 'kaykit-dungeon-pack',
        title: 'Dungeon Pack',
        artist: 'kaykit',
        styles: ['kaykit'],
        subpacks: [],
        assets: 10,
        previews: { thumb: 'https://example.test/thumbnail.png' },
      },
    ],
  };
  let saved = view.scope;
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/assets/scope') && init?.method === 'PUT') {
      saved = JSON.parse(String(init.body)).scope;
      return Response.json({ scope: saved });
    }
    if (url.endsWith('/assets/scope')) return Response.json({ ...view, scope: saved });
    if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game/assets/scope']}>
        <Routes>
          <Route path="/g/:gameId/assets/scope" element={<AssetScopeScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const select = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const kenney = await screen.findByRole('button', { name: 'Kenney, 3 packs' });
  expect(screen.getByRole('group', { name: 'Scope by' })).toHaveClass('ogm-glass-segmented');
  expect(screen.getByRole('button', { name: 'Artists' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('region', { name: 'Styles' })).not.toBeInTheDocument();
  expect(kenney.closest('.catalogue-scope-tiles')).toHaveClass('asset-browser-grid');
  expect(kenney.querySelector('.asset-browser-mosaic')).toHaveAttribute('data-size', '2');
  expect(kenney.querySelectorAll('img')[0]).toHaveAttribute('src', '/api/catalog/assets/kit/media/thumb');
  expect(kenney.querySelectorAll('img')[1]).toHaveAttribute('src', '/api/catalog/assets/village/media/sheet');
  expect(screen.getByRole('button', { name: 'KayKit, 1 pack' }).querySelector('img')).toBeNull();
  expect(screen.getByRole('button', { name: 'Save asset scope' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Back' })).toHaveClass('ogm-glass-orb');
  expect(screen.getByRole('button', { name: 'Save asset scope' })).toHaveClass('ogm-glass-orb', 'ogm-tone-info');
  fireEvent.click(kenney);
  expect(screen.getByRole('button', { name: 'Kenney, 3 packs, included' })).toHaveAttribute('aria-pressed', 'true');

  select('Styles');
  expect(screen.queryByRole('region', { name: 'Artists' })).not.toBeInTheDocument();
  const lowPoly = screen.getByRole('button', { name: 'Low-poly 3D, 2 packs' });
  expect(lowPoly).toHaveTextContent('Kenney');
  fireEvent.click(lowPoly);
  expect(lowPoly).toHaveAttribute('data-scope-state', 'included');
  fireEvent.click(lowPoly);
  expect(lowPoly).toHaveAttribute('data-scope-state', 'excluded');
  fireEvent.click(lowPoly);
  expect(lowPoly).not.toHaveAttribute('data-scope-state');
  fireEvent.error(lowPoly.querySelector('img')!);
  expect(lowPoly.querySelector('img')).toHaveAttribute('src', '/api/catalog/assets/village/media/sheet');
  fireEvent.error(lowPoly.querySelector('img')!);
  expect(lowPoly.querySelector('img')).toBeNull();
  expect(lowPoly.querySelector('.catalogue-image-fallback')).toBeInTheDocument();
  const tiny = screen.getByRole('button', { name: 'Kenney Tiny, 1 pack' });
  fireEvent.click(tiny);
  fireEvent.click(tiny);
  expect(screen.getByRole('button', { name: 'Kenney Tiny, 1 pack, excluded' })).toBeInTheDocument();

  select('Packs');
  expect(screen.queryByRole('region', { name: 'Styles' })).not.toBeInTheDocument();
  const castle = screen.getByRole('button', { name: 'Castle Kit, 20 assets, in scope' });
  expect(castle).toHaveClass('ogm-glass-menu-item');
  expect(castle.closest('.catalogue-scope-pack')).toHaveAttribute('data-in-scope');
  expect(castle.querySelector('img')).toHaveAttribute('src', '/api/catalog/assets/kit/media/thumb');
  expect(screen.getByRole('button', { name: 'walls, 4 assets' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tiny Dungeon, 10 assets' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Tiny Dungeon, 10 assets, in scope' })).not.toBeInTheDocument();
  expect(rawControls()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Save asset scope' }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/games/game/assets/scope',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          scope: {
            version: 1,
            include: { ...empty, artists: ['kenney'] },
            exclude: { ...empty, styles: ['kenney-tiny'] },
          },
        }),
      }),
    ),
  );
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save asset scope' })).toBeDisabled());
  select('Artists');
  expect(screen.getByRole('button', { name: 'Kenney, 3 packs, included' })).toBeInTheDocument();
});

it('keeps a newer draft through an earlier save and a catalogue refresh', async () => {
  type Scope = {
    version: 1;
    include: Record<keyof typeof empty, string[]>;
    exclude: Record<keyof typeof empty, string[]>;
  };
  let saved: Scope = { version: 1, include: empty, exclude: empty };
  let kayKitPacks = 1;
  let releaseSave: (response: Response) => void = () => {};
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/assets/scope') && init?.method === 'PUT') {
      saved = JSON.parse(String(init.body)).scope;
      return new Promise<Response>((resolve) => {
        releaseSave = resolve;
      });
    }
    if (url.endsWith('/assets/scope'))
      return Response.json({
        scope: saved,
        artists: [
          { id: 'kenney', label: 'Kenney', packs: 1, assets: 5 },
          { id: 'kaykit', label: 'KayKit', packs: kayKitPacks, assets: 5 },
        ],
        styles: [],
        packs: [],
      });
    if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
    return Response.json(null);
  });
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game/assets/scope']}>
        <Routes>
          <Route path="/g/:gameId/assets/scope" element={<AssetScopeScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Kenney, 1 pack' }));
  const save = screen.getByRole('button', { name: 'Save asset scope' });
  fireEvent.click(save);
  await waitFor(() => expect(saved.include.artists).toEqual(['kenney']));
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'KayKit, 1 pack' }));
  await act(async () => releaseSave(Response.json({ scope: saved })));
  await waitFor(() => expect(save).toBeEnabled());
  expect(screen.getByRole('button', { name: 'Kenney, 1 pack, included' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'KayKit, 1 pack, included' })).toBeInTheDocument();
  kayKitPacks = 2;
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['asset-scope', 'game'] });
  });
  const refreshed = await screen.findByRole('button', { name: 'KayKit, 2 packs, included' });
  expect(save).toBeEnabled();

  fireEvent.click(refreshed);
  fireEvent.click(screen.getByRole('button', { name: 'KayKit, 2 packs, excluded' }));
  expect(save).toBeDisabled();
  saved = { ...saved, exclude: { ...empty, artists: ['kaykit'] } };
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['asset-scope', 'game'] });
  });
  expect(await screen.findByRole('button', { name: 'KayKit, 2 packs, excluded' })).toBeInTheDocument();
  expect(save).toBeDisabled();
});

it('explains when the scope is inaccessible', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) =>
      String(input).includes('get-session')
        ? Response.json(null)
        : String(input).endsWith('/assets/scope')
          ? Response.json({ error: 'not_owner' }, { status: 403 })
          : Response.json({ id: 'game', title: 'Sample' }),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game/assets/scope']}>
        <Routes>
          <Route path="/g/:gameId/assets/scope" element={<AssetScopeScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to this asset scope.');
  expect(screen.getByRole('button', { name: 'Save asset scope' })).toBeDisabled();
});

it('retries an unavailable scope and opens the empty scope for editing', async () => {
  let scopeReads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('get-session')) return Response.json(null);
      if (url.endsWith('/assets/scope')) {
        scopeReads++;
        if (scopeReads === 1) return Response.json({ error: 'catalog_unavailable' }, { status: 503 });
        return Response.json({
          scope: { version: 1, include: empty, exclude: empty },
          artists: [{ id: 'kenney', label: 'Kenney', packs: 1, assets: 1 }],
          styles: [],
          packs: [],
        });
      }
      return Response.json({ id: 'game', title: 'Sample' });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game/assets/scope']}>
        <Routes>
          <Route path="/g/:gameId/assets/scope" element={<AssetScopeScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kenney, 1 pack' }));
  expect(screen.getByRole('button', { name: 'Save asset scope' })).toBeEnabled();
});

it('hides cached scope when a refresh reports revoked access', async () => {
  let scopeReads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('get-session')) return Response.json(null);
      if (url.endsWith('/assets/scope')) {
        scopeReads++;
        if (scopeReads > 1) return Response.json({ error: 'forbidden' }, { status: 403 });
        return Response.json({
          scope: { version: 1, include: empty, exclude: empty },
          artists: [{ id: 'kenney', label: 'Kenney', packs: 1, assets: 1 }],
          styles: [],
          packs: [],
        });
      }
      return Response.json({ id: 'game', title: 'Sample' });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game/assets/scope']}>
        <Routes>
          <Route path="/g/:gameId/assets/scope" element={<AssetScopeScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Kenney, 1 pack' })).toBeInTheDocument();
  await client.invalidateQueries({ queryKey: ['asset-scope', 'game'] });
  expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access');
  expect(screen.queryByRole('button', { name: 'Kenney, 1 pack' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Save asset scope' })).toBeDisabled();
});

it('takes a read-only visitor back to the game without fetching the scope', async () => {
  const fetcher = vi.fn(async (input: string | URL | Request) =>
    String(input).includes('get-session') ? Response.json(null) : Response.json({ id: 'game', title: 'Sample' }),
  );
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game/assets/scope']}>
        <Routes>
          <Route path="/g/:gameId" element={<Outlet context={{ readOnly: true }} />}>
            <Route index element={<p>Game destination</p>} />
            <Route path="assets/scope" element={<AssetScopeScreen />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('You do not have access');
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/assets/scope'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(await screen.findByText('Game destination')).toBeInTheDocument();
});

it('offers an access retry when game metadata is unavailable', async () => {
  const retryAccess = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) =>
      String(input).includes('get-session')
        ? Response.json(null)
        : Response.json({ error: 'offline' }, { status: 503 }),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game/assets/scope']}>
        <Routes>
          <Route element={<Outlet context={{ readOnly: true, accessUnavailable: true, retryAccess }} />}>
            <Route path="/g/:gameId/assets/scope" element={<AssetScopeScreen />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load the asset scope');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(retryAccess).toHaveBeenCalledOnce();
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { GameMenuProvider } from '../../../app/GameMenu';
import { rawControls } from '../../../test/library-controls';
import { AllowlistScreen } from './AllowlistScreen';

afterEach(() => vi.unstubAllGlobals());

it('selects a catalogue asset and commits it to the game allowlist', async () => {
  let finishPost!: (response: Response) => void;
  const postResponse = new Promise<Response>((resolve) => {
    finishPost = resolve;
  });
  const asset = {
    id: 'asset-a',
    title: 'Knight',
    kind: 'sprite',
    style: 'pixel',
    pack: { id: 'pack', title: 'Pack' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game', 'style-reference'], attribution: null },
    aiGenerated: true,
    previews: {},
    usedIn: [],
  };
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') return postResponse;
    if (url.endsWith('/editor/library')) return Response.json({ set: 'pixel-set' });
    if (url === '/api/catalog/style-families') return Response.json([{ id: 'pixel', sets: [{ id: 'pixel-set' }] }]);
    if (url.startsWith('/api/catalog/assets')) {
      const nextPage = url.includes('cursor=next');
      return Response.json({
        assets: nextPage ? [asset] : [{ ...asset, id: 'collection', title: 'Collection', cardType: 'collection' }],
        nextCursor: nextPage ? null : 'next',
        facets: { license: {} },
      });
    }
    if (url.endsWith('/assets/allowlist')) return Response.json({ assets: [] });
    if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={['/g/game/assets?add=1']}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Knight, Pack' }, { timeout: 30_000 }));
  expect(screen.queryByRole('button', { name: 'Collection, Pack' })).not.toBeInTheDocument();
  expect(
    fetcher.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith('/api/catalog/assets'))
      .every((url) => !url.includes('aiGenerated')),
  ).toBe(true);
  const pages = fetcher.mock.calls.filter(([url]) => String(url).startsWith('/api/catalog/assets'));
  expect(pages.length).toBeGreaterThanOrEqual(2);
  for (const [url, init] of pages) {
    const params = new URL(String(url), 'https://example.test').searchParams;
    expect(params.get('limit')).toBe('100');
    expect(params.get('view')).toBe('tile');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  }
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add from the catalogue' }));
  expect(await screen.findByRole('button', { name: 'Add 0 to Sample' })).toBeDisabled();
  fireEvent.click(await screen.findByRole('button', { name: 'Knight, Pack' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 to Sample' }));
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Knight, Pack' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
  });
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/games/game/assets/allowlist',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ ids: ['asset-a'] }) }),
    ),
  );
  finishPost(Response.json({ ok: true, sha: 'commit' }));
});

it('shows allowed sprite sheets under the Sprites tab', async () => {
  const asset = {
    id: 'sheet-a',
    title: 'Sheet',
    kind: 'sheet',
    pack: { id: 'pack', title: 'Pack' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game', 'style-reference'], attribution: null },
    aiGenerated: false,
    previews: {},
    usedIn: [],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/assets/allowlist')) return Response.json({ assets: [{ id: asset.id, asset }] });
      if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
      return new Response(null, { status: 404 });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={['/g/game/assets']}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Sheet, Pack' }, { timeout: 30_000 })).toBeVisible();
});

it('lists the assets a game already uses, and they stay addable to its allowlist (#2095)', async () => {
  const asset = {
    id: 'used-a',
    title: 'Used',
    kind: 'sprite',
    pack: { id: 'pack', title: 'Pack' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game', 'style-reference'], attribution: null },
    aiGenerated: false,
    previews: {},
    usedIn: [{ game: 'sample', file: 'src/a.ts', line: 1 }],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/assets/allowlist')) return Response.json({ assets: [], used: [asset] });
      if (url.endsWith('/editor/library')) return Response.json({});
      if (url === '/api/catalog/style-families') return Response.json([]);
      if (url.startsWith('/api/catalog/assets'))
        return Response.json({ assets: [asset], nextCursor: null, facets: { license: {} } });
      if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
      return new Response(null, { status: 404 });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={['/g/game/assets']}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Used, Pack' }, { timeout: 30_000 })).toBeVisible();
  // Core #2423: the header, detail panel and add button come from the UI library.
  for (const name of ['Back', 'Asset scope', 'Menu', 'Add from the catalogue']) {
    expect(screen.getByRole('button', { name })).toHaveClass('ogm-glass-orb');
  }
  const detail = screen.getByRole('region', { name: 'Used is used in' });
  expect(detail).toHaveClass('ogm-glass-pane');
  expect(detail.querySelector('.ogm-glass-row')).toHaveTextContent('src/a.ts');
  expect(rawControls()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Add from the catalogue' }));
  expect(await screen.findByRole('button', { name: 'Add 0 to Sample' })).toBeDisabled();
  expect(await screen.findByRole('button', { name: 'Used, Pack' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Add 0 to Sample' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
  expect(screen.getByRole('combobox', { name: 'Type' }).parentElement).toHaveClass('ogm-glass-select');
  expect(screen.getByRole('combobox', { name: 'Licence' }).parentElement).toHaveClass('ogm-glass-select');
  expect(screen.getByRole('button', { name: 'Sample style' })).toHaveClass('catalogue-chip');
  expect(rawControls()).toEqual([]);
});

it('shows admitted atlas sprites and omits exclusions', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const asset = {
    id: `t1:${atlas}/sprites/1@1.4m`,
    title: 'Potion',
    kind: 'sprite',
    pack: { id: atlas, title: 'Atlas' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    aiGenerated: true,
    previews: {},
    usedIn: [
      { game: 'sample', file: 'a.ts', line: 1 },
      { game: 'other', file: 'b.ts', line: 2 },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/assets/allowlist'))
        return Response.json({
          gameSlug: 'sample',
          assets: [],
          packRules: { packs: [{ id: atlas }], excluded: [`t1:${atlas}/sprites/2@1.4m`] },
        });
      if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
      if (url.startsWith('/api/catalog/assets'))
        return Response.json({
          assets: [asset, { ...asset, id: `t1:${atlas}/sprites/2@1.4m`, title: 'Excluded' }],
          nextCursor: null,
          facets: { license: {} },
        });
      return new Response(null, { status: 404 });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={['/g/game/assets']}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: /Potion, Atlas/ }, { timeout: 30_000 })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Excluded, Atlas/ })).toBeNull();
  expect(screen.getByText('a.ts')).toBeInTheDocument();
  expect(screen.queryByText('b.ts')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Models' }));
  expect(screen.queryByRole('button', { name: /Potion, Atlas/ })).toBeNull();
});

it('allows an excluded atlas sprite to be added again', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const id = `t1:${atlas}/sprites/1@1.4m`;
  const asset = {
    id,
    title: 'Potion',
    kind: 'sprite',
    pack: { id: atlas, title: 'Atlas' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    aiGenerated: true,
    previews: {},
    usedIn: [],
  };
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') return Response.json({ ok: true, sha: 'commit' });
    if (url.endsWith('/assets/allowlist'))
      return Response.json({ assets: [], packRules: { packs: [{ id: atlas }], excluded: [id] } });
    if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
    if (url.endsWith('/editor/library')) return Response.json({});
    if (url === '/api/catalog/style-families') return Response.json([]);
    if (url.startsWith('/api/catalog/assets'))
      return Response.json({ assets: [asset], nextCursor: null, facets: { license: {} } });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={['/g/game/assets?add=1']}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  const tile = await screen.findByRole('button', { name: /Potion, Atlas/ }, { timeout: 30_000 });
  expect(tile).toBeEnabled();
  fireEvent.click(tile);
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 to Sample' }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/games/game/assets/allowlist',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ ids: [id] }) }),
    ),
  );
});

it('restarts atlas paging when a catalogue cursor expires', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const asset = {
    id: `t1:${atlas}/sprites/1@1.4m`,
    title: 'Potion',
    kind: 'sprite',
    pack: { id: atlas, title: 'Atlas' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    aiGenerated: true,
    previews: {},
    usedIn: [],
  };
  let firstPages = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/assets/allowlist'))
        return Response.json({ assets: [], packRules: { packs: [{ id: atlas }], excluded: [] } });
      if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
      if (url.startsWith('/api/catalog/assets')) {
        if (url.includes('cursor=')) return new Response('', { status: 409 });
        firstPages++;
        return Response.json({
          assets: [asset],
          nextCursor: firstPages < 3 ? `stale-${firstPages}` : null,
          facets: { license: {} },
        });
      }
      return new Response(null, { status: 404 });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={client}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={['/g/game/assets']}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: /Potion, Atlas/ }, { timeout: 30_000 });
  fireEvent.scroll(container.querySelector('.allowlist-tiles')!);
  await waitFor(() => expect(firstPages).toBe(2));
  await waitFor(() =>
    expect(client.getQueryData(['allowlist-atlas', 'game', undefined, 'sprite'])).toMatchObject({
      pages: [{ nextCursor: 'stale-2' }],
    }),
  );
  fireEvent.scroll(container.querySelector('.allowlist-tiles')!);
  await waitFor(() => expect(firstPages).toBe(3));
});

it('returns to the original editor slot after adding a music asset', async () => {
  const { useLocation, useNavigate } = await import('react-router');
  function Destination() {
    const location = useLocation();
    return <output data-testid="destination">{location.pathname + location.search}</output>;
  }
  function CatalogueWithRoomChange() {
    const location = useLocation();
    const navigate = useNavigate();
    return (
      <>
        <button
          onClick={() => {
            const search = new URLSearchParams(location.search);
            search.set('v', 'updated-branch');
            search.set('room', 'new-room');
            navigate(`${location.pathname}?${search}`);
          }}
        >
          Update room
        </button>
        <AllowlistScreen />
      </>
    );
  }
  let finishSave!: (value: Response) => void;
  const saveResponse = new Promise<Response>((resolve) => {
    finishSave = resolve;
  });
  const asset = {
    id: 'track-a',
    title: 'Track',
    kind: 'music',
    pack: { id: 'pack', title: 'Pack' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    previews: { source: '/api/catalog/media/track' },
    usedIn: [],
  };
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') return saveResponse;
    if (url.endsWith('/editor/library')) return Response.json({});
    if (url === '/api/catalog/style-families') return Response.json([]);
    if (url.startsWith('/api/catalog/assets'))
      return Response.json({
        assets: [asset, { ...asset, id: 'uncarded', title: 'Unindexed track', unindexed: true }],
        editorFilterApplied: true,
        nextCursor: null,
        facets: { license: {} },
      });
    if (url.endsWith('/assets/allowlist')) return Response.json({ assets: [] });
    if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  const returnTo = '/g/game?mode=edit&v=branch&assetPicker=scene.music';
  const query = new URLSearchParams({ mode: 'edit', v: 'branch', add: '1', kind: 'music', returnTo });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  client.setQueryData(['editor-picker-allowlist', 'game', 'creator'], { assets: [] });
  render(
    <QueryClientProvider client={client}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={[`/g/game/assets?${query}`]}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<CatalogueWithRoomChange />} />
            <Route path="/g/:gameId" element={<Destination />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Track, Pack' }));
  expect(screen.queryByRole('button', { name: 'Unindexed track, Pack' })).toBeNull();
  expect(screen.getByRole('combobox', { name: 'Type' })).toHaveValue('music');
  expect(
    fetcher.mock.calls.some(
      ([url]) =>
        String(url).startsWith('/api/catalog/assets?') &&
        new URL(String(url), 'http://local.test').searchParams.get('kind') === 'music',
    ),
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 to Sample' }));
  fireEvent.click(screen.getByRole('button', { name: 'Update room' }));
  finishSave(Response.json({ ok: true, sha: 'commit' }));
  const destination = new URL((await screen.findByTestId('destination')).textContent!, 'https://example.test');
  expect(Object.fromEntries(destination.searchParams)).toEqual({
    mode: 'edit',
    v: 'updated-branch',
    room: 'new-room',
    assetPicker: 'scene.music',
  });
  expect(client.getQueryState(['editor-picker-allowlist', 'game', 'creator'])?.isInvalidated).toBe(true);
});

it('shows universal music when the game has a visual style', async () => {
  const asset = {
    id: 'track',
    title: 'Universal track',
    kind: 'music',
    style: 'any',
    pack: { id: 'pack', title: 'Pack' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    previews: { source: '/api/catalog/media/track' },
    usedIn: [],
  };
  const fetcher = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/editor/library')) return Response.json({ set: 'dungeon' });
    if (url === '/api/catalog/style-families')
      return Response.json([{ id: 'chunky-low-poly', sets: [{ id: 'dungeon' }] }]);
    if (url.startsWith('/api/catalog/assets')) {
      const styles = new URL(url, 'http://local.test').searchParams.getAll('style');
      return Response.json({
        assets: styles.length === 0 || styles.includes('any') ? [asset] : [],
        editorFilterApplied: true,
        nextCursor: null,
        facets: { license: {} },
      });
    }
    if (url.endsWith('/assets/allowlist')) return Response.json({ assets: [] });
    if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  const returnTo = '/g/game?mode=edit&assetPicker=scene.music';
  const query = new URLSearchParams({ add: '1', kind: 'music', returnTo });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={[`/g/game/assets?${query}`]}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Universal track, Pack' })).toBeVisible();
});

it('shows only playable animations compatible with the returning editor slot', async () => {
  const base = {
    kind: 'animation',
    pack: { id: 'pack', title: 'Pack' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    previews: { source: '/api/catalog/media/clip' },
    clips: [{ name: 'swing', duration_s: 1 }],
    usedIn: [],
  };
  const assets = [
    { ...base, id: 'yes', title: 'Compatible', targetRigId: 'rig:hero' },
    { ...base, id: 'no', title: 'Other rig', targetRigId: 'rig:other' },
    { ...base, id: 'empty', title: 'No clips', targetRigId: 'rig:hero', clips: [] },
    { ...base, id: 'model', title: 'Own clips', kind: 'model', rigId: 'rig:hero' },
    { ...base, id: 'other-model', title: 'Other model', kind: 'model', rigId: 'rig:other' },
  ];
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') return Response.json({ ok: true, sha: 'commit' });
    if (url.endsWith('/editor/library')) return Response.json({});
    if (url === '/api/catalog/style-families') return Response.json([]);
    if (url.startsWith('/api/catalog/assets')) {
      const kind = new URL(url, 'http://local.test').searchParams.get('kind');
      const result = kind === 'model' ? assets.filter((asset) => asset.kind === 'model') : assets;
      return Response.json({ assets: result, nextCursor: null, facets: { license: {} }, editorFilterApplied: true });
    }
    if (url.endsWith('/assets/allowlist')) return Response.json({ assets: [] });
    if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  const returnTo = '/g/game?mode=edit&assetPicker=hero.attack';
  const query = new URLSearchParams({ add: '1', kind: 'animation', rigId: 'rig:hero', returnTo });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={[`/g/game/assets?${query}`]}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
            <Route path="/g/:gameId" element={<output data-testid="returned">Editor</output>} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Compatible, Pack' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Own clips, Pack' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Other rig, Pack' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'No clips, Pack' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Other model, Pack' })).toBeNull();
  const search = fetcher.mock.calls.map(([url]) => String(url)).find((url) => url.startsWith('/api/catalog/assets'))!;
  expect(new URL(search, 'http://local.test').searchParams.getAll('kind')).toEqual(['animation', 'model']);
  expect(new URL(search, 'http://local.test').searchParams.get('editorKind')).toBe('animation');
  expect(new URL(search, 'http://local.test').searchParams.get('editorRig')).toBe('rig:hero');
  expect(new URL(search, 'http://local.test').searchParams.get('view')).toBe('tile');
  const searchCall = fetcher.mock.calls.find(([url]) => String(url) === search);
  expect(searchCall?.[1]?.signal).toBeInstanceOf(AbortSignal);
  const types = screen.getByRole('combobox', { name: 'Type' });
  expect([...types.querySelectorAll('option')].map((option) => option.value)).toEqual(['model', 'animation']);
  fireEvent.change(types, { target: { value: 'model' } });
  expect(await screen.findByRole('button', { name: 'Own clips, Pack' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Other model, Pack' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Own clips, Pack' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 to Sample' }));
  expect(await screen.findByTestId('returned')).toBeVisible();
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/games/game/assets/allowlist',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ ids: ['model'] }) }),
  );
});

it('stops with a recoverable error when an older catalogue API cannot filter editor candidates', async () => {
  const fetcher = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/editor/library')) return Response.json({});
    if (url === '/api/catalog/style-families') return Response.json([]);
    if (url.startsWith('/api/catalog/assets'))
      return Response.json({ assets: [], nextCursor: 'next', facets: { license: {} } });
    if (url.endsWith('/assets/allowlist')) return Response.json({ assets: [] });
    if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Sample' });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  const query = new URLSearchParams({
    mode: 'edit',
    add: '1',
    kind: 'music',
    returnTo: '/g/game?mode=edit&assetPicker=scene.music',
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={[`/g/game/assets?${query}`]}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load assets. Try again.');
  expect(fetcher.mock.calls.filter(([url]) => String(url).startsWith('/api/catalog/assets'))).toHaveLength(1);
});

it('returns to the editor when closing the picker catalogue without adding anything', async () => {
  const { useLocation } = await import('react-router');
  function Destination() {
    const location = useLocation();
    return <output data-testid="destination">{location.pathname + location.search}</output>;
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 404 })),
  );
  const returnTo = '/g/game?mode=edit&assetPicker=hero.attack&assetPickerTarget=hero';
  const query = new URLSearchParams({ add: '1', kind: 'animation', returnTo });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={[`/g/game/assets?${query}`]}>
          <Routes>
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />} />
            <Route path="/g/:gameId" element={<Destination />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.getByTestId('destination')).toHaveTextContent(returnTo);
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import { GameMenuProvider } from '../../../app/GameMenu';
import { AllowlistScreen } from './AllowlistScreen';

const calls = vi.hoisted(() => ({
  stage: vi.fn(),
  openChat: vi.fn(),
  session: null as { user: { id: string } } | null,
}));
vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: calls.session }) }));
vi.mock('../../../features/build-chat/asset-draft', () => ({
  editorAssetDraftKey: (game: string, branch: string) => `edit:${game}:${branch}`,
  stageChatAssets: calls.stage,
}));
vi.mock('../../../features/build-chat/dock', () => ({ useDock: { getState: () => ({ startEdit: calls.openChat }) } }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function browserResponse(assets: readonly unknown[], editorFilterApplied = true) {
  return Response.json({ trail: [], categories: [], packs: {}, assets, editorFilterApplied, nextCursor: null });
}

function visit(path = '/g/game/assets', readOnly = false, jobBranch?: string, ownerId?: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const tile = {
        id: 'knight',
        title: 'Knight',
        kind: 'sprite',
        pack: { id: 'pack', title: 'Pack' },
        license: 'CC0-1.0',
        rights: { uses: ['in-game'], attribution: null },
        previews: {},
        usedIn: [
          { game: 'sample', file: 'src/level.ts', line: 7 },
          { game: 'other', file: 'src/other.ts', line: 11 },
        ],
      };
      if (url.endsWith('/assets/allowlist')) return Response.json({ assets: [{ id: 'knight' }] });
      if (url === '/api/catalog/browser') return browserResponse([tile]);
      if (url === '/api/catalog/style-families') return Response.json([]);
      return Response.json({ id: 'game', title: 'Sample', slug: 'sample', canEdit: true, ownerId });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/g/:gameId" element={<Outlet context={{ readOnly, jobBranch }} />}>
              <Route index element={<p>Editor</p>} />
              <Route path="assets" element={<AllowlistScreen />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
}

it('opens the shared browser in Allowed scope and keeps the usage detail scoped to the game', async () => {
  visit();
  expect(await screen.findByRole('button', { name: 'Review Knight, thumbs up' }, { timeout: 15_000 })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Allowed', pressed: true })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Back' })).toHaveClass('ogm-glass-orb');
  expect(screen.getByRole('button', { name: 'Asset scope' })).toHaveClass('ogm-glass-orb');
  // The studio menu is hidden on this page, so a button for it opened nothing and paused the next game (#3645).
  expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Review Knight, thumbs up' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Knight' })).getByRole('button', { name: 'Details' }));
  expect(screen.getByRole('dialog', { name: 'Knight' })).toBeVisible();
  expect(screen.getByText('src/level.ts')).toBeVisible();
  expect(screen.queryByText('src/other.ts')).toBeNull();
});

it('goes back to the game when the page was opened by its address', () => {
  visit();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('Editor')).toBeVisible();
});

it('opens Add links in All assets and stages IDs on the canonical main branch before opening chat', async () => {
  visit('/g/game/assets?add=1&v=b_main', false, 'main');
  const tile = await screen.findByRole('button', { name: 'Select Knight' }, { timeout: 15_000 });
  expect(screen.getByRole('button', { name: 'All assets', pressed: true })).toBeVisible();
  fireEvent.click(tile);
  fireEvent.click(screen.getByRole('button', { name: 'Add a note to the selection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(calls.stage).toHaveBeenCalledWith('edit:game:main', [
    expect.objectContaining({ id: 'knight', name: 'Knight' }),
  ]);
  expect(calls.openChat).toHaveBeenCalledWith({ gameId: 'game', branchId: 'main', title: 'Sample' });
  expect(screen.getByText('Editor')).toBeVisible();
});

it('queues a selection vote until Send updates the game and attaches it to chat', async () => {
  visit();
  fireEvent.click(await screen.findByRole('button', { name: 'Select Knight' }, { timeout: 15_000 }));
  fireEvent.click(screen.getByRole('button', { name: 'Add a note to the selection' }));
  const vote = screen.getByRole('dialog', { name: '1 selected' });
  fireEvent.click(within(vote).getByRole('button', { name: 'Thumbs down' }));
  fireEvent.click(within(vote).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const persisted = [
    '/api/v1/games/game/assets/allowlist/dislikes',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ ids: ['knight'], note: 'Thumbs down', source: 'Game assets' }),
    }),
  ];
  expect(fetch).not.toHaveBeenCalledWith(...persisted);
  expect(calls.stage).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Review Knight, thumbs down' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Send 1 review to the agent' }));
  expect(await screen.findByText('Editor')).toBeVisible();
  expect(fetch).toHaveBeenCalledWith(...persisted);
  expect(calls.stage).toHaveBeenCalledWith('edit:game:main', [
    expect.objectContaining({ id: 'knight', review: 'avoid' }),
  ]);
});

it('keeps manual asset ratings available on a copy without opening chat', async () => {
  visit('/g/game/assets?v=preview');
  fireEvent.click(await screen.findByRole('button', { name: 'Select Knight' }, { timeout: 15_000 }));
  expect(screen.queryByRole('button', { name: 'Add a note to the selection' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Attach to chat' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Thumbs down on the selection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply to the selection' }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/games/game/assets/allowlist/dislikes',
      expect.objectContaining({ method: 'POST' }),
    ),
  );
  expect(calls.stage).not.toHaveBeenCalled();
  expect(calls.openChat).not.toHaveBeenCalled();
});

it('does not open an edit draft when the route is read-only', async () => {
  visit('/g/game/assets', true);
  fireEvent.click(await screen.findByRole('button', { name: 'Select Knight' }, { timeout: 15_000 }));
  expect(screen.queryByRole('button', { name: 'Attach to chat' })).toBeNull();
  expect(calls.stage).not.toHaveBeenCalled();
  expect(calls.openChat).not.toHaveBeenCalled();
});

it.each(['me', 'someone-else'])(
  'leads to the private chat for its owner only, in a game of %s (#3791)',
  async (owner) => {
    vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
    calls.session = { user: { id: 'me' } };
    onTestFinished(() => {
      vi.unstubAllEnvs();
      calls.session = null;
    });
    visit('/g/game/assets', false, undefined, owner);
    fireEvent.click(await screen.findByRole('button', { name: 'Select Knight' }, { timeout: 15_000 }));
    // A review of one asset and a note on several both go to the chat. Without the chat, an asset can still be rated.
    const toChat = ['Review Knight, thumbs up', 'Add a note to the selection'];
    const rate = 'Thumbs down on the selection';
    const shown = [...toChat, rate].filter((name) => screen.queryByRole('button', { name }));
    expect(shown).toEqual(owner === 'me' ? toChat : [rate]);
  },
);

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
    if (url === '/api/catalog/browser')
      return browserResponse([asset, { ...asset, id: 'uncarded', title: 'Unindexed track', unindexed: true }]);
    if (init?.method === 'POST') return saveResponse;
    if (url.endsWith('/editor/library')) return Response.json({});
    if (url === '/api/catalog/style-families') return Response.json([]);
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
  fireEvent.click(await screen.findByRole('button', { name: /Select Track/ }));
  expect(screen.queryByRole('button', { name: /Select Unindexed track/ })).toBeNull();
  expect(screen.getByRole('combobox', { name: 'Type' })).toHaveValue('music');
  expect(
    fetcher.mock.calls.some(
      ([url, init]) =>
        url === '/api/catalog/browser' && !!init?.body && JSON.parse(String(init.body)).editorKind === 'music',
    ),
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Thumbs up on the selection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply to the selection' }));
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
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/editor/library')) return Response.json({ set: 'dungeon' });
    if (url === '/api/catalog/style-families')
      return Response.json([{ id: 'chunky-low-poly', packs: [], sets: [{ id: 'dungeon', packs: [] }] }]);
    if (url === '/api/catalog/browser') {
      const body = JSON.parse(String(init?.body));
      return browserResponse(body.editorStyle === 'chunky-low-poly' ? [asset] : []);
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
  expect(await screen.findByRole('button', { name: /Select Universal track/ })).toBeVisible();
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
    if (url === '/api/catalog/browser') {
      const body = JSON.parse(String(init?.body));
      return browserResponse(assets.filter((asset) => body.kinds.includes(asset.kind)));
    }
    if (init?.method === 'POST') return Response.json({ ok: true, sha: 'commit' });
    if (url.endsWith('/editor/library')) return Response.json({});
    if (url === '/api/catalog/style-families') return Response.json([]);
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
  expect(await screen.findByRole('button', { name: /^Compatible(?:,|$)/ }, { timeout: 15_000 })).toBeVisible();
  expect(screen.getByRole('button', { name: /^Own clips(?:,|$)/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Other rig(?:,|$)/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^No clips(?:,|$)/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Other model(?:,|$)/ })).toBeNull();
  const searchCall = fetcher.mock.calls.find(([url]) => url === '/api/catalog/browser');
  expect(JSON.parse(String(searchCall?.[1]?.body))).toMatchObject({
    kinds: ['animation', 'model'],
    editorKind: 'animation',
    editorRig: 'rig:hero',
    results: true,
  });
  expect(searchCall?.[1]?.signal).toBeInstanceOf(AbortSignal);
  const types = screen.getByRole('combobox', { name: 'Type' });
  expect([...types.querySelectorAll('option')].map((option) => option.value)).toEqual(['model', 'animation']);
  fireEvent.change(types, { target: { value: 'model' } });
  expect(await screen.findByRole('button', { name: /^Own clips(?:,|$)/ }, { timeout: 15_000 })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Other model(?:,|$)/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Select Own clips' }));
  fireEvent.click(screen.getByRole('button', { name: 'Thumbs up on the selection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply to the selection' }));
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
    if (url === '/api/catalog/browser') return browserResponse([], false);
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
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the catalogue.');
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/catalog/browser')).toHaveLength(1);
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

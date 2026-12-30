import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { resetLocalReviewDrafts } from '../../components/asset-browser/local-reviews';
import { editorAssetDraftKey, readChatAssets, resetChatAssetDrafts } from '../../features/build-chat/asset-draft';
import { useDock } from '../../features/build-chat/dock';
import { CatalogueScreen } from './CatalogueScreen';

afterEach(() => {
  vi.unstubAllGlobals();
  resetChatAssetDrafts();
  resetLocalReviewDrafts();
  useDock.getState().reset();
});

const asset = (id: string, title: string) => ({
  id,
  title,
  kind: 'model',
  pack: { id: 'kenney-mini-dungeon', title: 'Mini Dungeon' },
  license: 'CC0',
  rights: { uses: ['in-game', 'style-reference'] },
  previews: {},
});
function renderAt(url: string | { pathname: string; state: unknown }, history: string[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function View() {
    const location = useLocation();
    return location.pathname === '/all/catalogue' ? (
      <CatalogueScreen />
    ) : (
      <div>{location.pathname + location.search}</div>
    );
  }
  const router = createMemoryRouter([{ path: '*', element: <View /> }], { initialEntries: [...history, url] });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return Object.assign(router, { client });
}
const page = (value: object = {}) =>
  Response.json({ categories: [], assets: [], trail: [], packs: {}, nextCursor: null, ...value });

it('drills through look and family before the asset category, then follows the breadcrumb back', async () => {
  const nodes = [
    ['visual', 'Visual'],
    ['lowpoly', 'Low Poly'],
    ['kenney-3d', 'Kenney 3D'],
    ['monsters', 'Monsters'],
  ] as const;
  const requests: string[][] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.endsWith('/browser')) return Response.json(url.endsWith('/packs') ? { packs: [] } : []);
      const { path } = JSON.parse(String(init?.body)) as { path: string[] };
      requests.push(path);
      const next = nodes[path.length];
      const trail = nodes.slice(0, path.length).map(([id, label]) => ({ id, label }));
      return next
        ? page({ trail, categories: [{ id: next[0], label: next[1], packs: 1, samples: [], count: 1 }] })
        : page({ trail, assets: [asset('kenney/orc', 'Orc')] });
    }),
  );
  renderAt({ pathname: '/all/catalogue', state: { from: '/all?sort=recent' } });
  for (const [, name] of nodes) fireEvent.click(await screen.findByRole('button', { name: `${name}, 1 assets` }));
  expect(await screen.findByRole('button', { name: 'Review Orc' })).toBeVisible();
  expect(requests).toContainEqual(nodes.map(([id]) => id));
  const breadcrumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }));
  fireEvent.click(breadcrumbs.getByRole('button', { name: 'Low Poly' }));
  expect(await screen.findByRole('button', { name: 'Kenney 3D, 1 assets' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('/all?sort=recent')).toBeVisible();
});

it('opens a linked audio album and steps up from the current breadcrumb path', async () => {
  const nodes = [
    { id: 'audio', label: 'Audio' },
    { id: 'music', label: 'Music' },
    { id: 'chiptune', label: 'Chiptune' },
    { id: 'pack', label: 'Chip Album' },
  ];
  const track = {
    ...asset('track', 'Track'),
    kind: 'music',
    pack: { id: 'pack', title: 'Chip Album' },
    previews: { source: '/api/catalog/assets/track/media/source' },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/packs')) return Response.json({ packs: [{ id: 'pack', title: 'Chip Album' }] });
      if (!url.endsWith('/browser')) return Response.json([]);
      const { path } = JSON.parse(String(init?.body)) as { path: string[] };
      return page({ trail: nodes.slice(0, path.length), assets: path.length >= 3 ? [track] : [] });
    }),
  );
  renderAt('/all/catalogue?at=music&sub=all&genre=chiptune&open=pack');
  const breadcrumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }));
  const back = () => fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(await screen.findByRole('button', { name: 'Play Track' })).toBeEnabled();
  expect(breadcrumbs.getByRole('button', { name: 'Chip Album' })).toHaveAttribute('aria-current', 'page');
  back();
  expect(breadcrumbs.getByRole('button', { name: 'Chiptune' })).toHaveAttribute('aria-current', 'page');
  expect(breadcrumbs.queryByRole('button', { name: 'Chip Album' })).toBeNull();
  back();
  expect(breadcrumbs.getByRole('button', { name: 'Music' })).toHaveAttribute('aria-current', 'page');
  fireEvent.click(breadcrumbs.getByRole('button', { name: 'Audio' }));
  back();
  expect(breadcrumbs.getByRole('button', { name: 'Assets' })).toHaveAttribute('aria-current', 'page');
  back();
  expect(screen.getByText('/all')).toBeVisible();
});

it('loads sound effects directly when an older link names an album without a category', async () => {
  const track = {
    ...asset('thud', 'Thud'),
    kind: 'sfx',
    pack: { id: 'impact', title: 'Impact Sounds' },
    previews: { source: '/api/catalog/assets/thud/media/source' },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/packs')) return Response.json({ packs: [{ id: 'impact', title: 'Impact Sounds' }] });
      if (!url.endsWith('/browser')) return Response.json([]);
      const { packs, results } = JSON.parse(String(init?.body)) as { packs?: string[]; results?: boolean };
      return page({ assets: packs?.includes('impact') && results ? [track] : [], packs: { impact: 1 } });
    }),
  );
  renderAt('/all/catalogue?kind=sfx&pack=impact');
  const album = await screen.findByRole('group', { name: 'Impact Sounds' });
  expect(within(album).getByRole('button', { name: 'Play Thud' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.queryByRole('group', { name: 'Impact Sounds' })).toBeNull();
  expect(
    within(screen.getByRole('navigation', { name: 'Breadcrumbs' })).getByRole('button', { name: 'SFX' }),
  ).toHaveAttribute('aria-current', 'page');
});

it('opens every effect from an older effects link, whatever kind their cards have', async () => {
  const requests: object[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.endsWith('/browser')) return Response.json(url.endsWith('/packs') ? { packs: [] } : []);
      requests.push(JSON.parse(String(init?.body)) as object);
      return page();
    }),
  );
  renderAt('/all/catalogue?kind=effect');
  await waitFor(() => expect(requests).toContainEqual({ path: ['vfx'] }));
});

it('uses the type filter without treating it as a genre on an older music link', async () => {
  const requests: object[] = [];
  const track = { ...asset('loop', 'Music Loop'), kind: 'music', pack: { id: 'loops', title: 'Loops' } };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/packs')) return Response.json({ packs: [] });
      if (!url.endsWith('/browser')) return Response.json([]);
      const body = JSON.parse(String(init?.body)) as { path: string[]; types?: string[]; results?: boolean };
      requests.push(body);
      return page({ assets: body.path.length === 2 && body.types?.includes('loop') && body.results ? [track] : [] });
    }),
  );
  renderAt('/all/catalogue?at=music&sub=loop');
  expect(await screen.findByRole('group', { name: 'Loops' })).toBeVisible();
  expect(requests).toContainEqual(expect.objectContaining({ path: ['audio', 'music'], types: ['loop'] }));
});

it.each([
  { category: 'visual', label: 'Visual', via: 'breadcrumbs' },
  { category: 'visual', label: 'Visual', via: 'browser history' },
  { category: 'animation', label: 'Animation', via: 'breadcrumbs' },
])('keeps the $label pack while browsing and clears it at Assets via $via', async ({ category, label, via }) => {
  const pack = 'mini-dungeon';
  const path = [
    { id: category, label },
    { id: 'lowpoly', label: 'Low Poly' },
  ];
  const family = { id: 'kenney-3d', label: 'Kenney 3D', packs: 2, samples: [] };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.endsWith('/browser')) return Response.json(url.endsWith('/packs') ? { packs: [] } : []);
      const body = JSON.parse(String(init?.body)) as { path: string[]; packs?: string[]; facetsOnly?: boolean };
      const narrowed = body.packs?.includes(pack);
      const packs = { [pack]: 1, 'mini-farm': 1 };
      if (body.facetsOnly) return page({ packs });
      if (!body.path.length)
        return page({
          categories: narrowed ? [] : [{ id: 'audio', label: 'Audio', count: 1, packs: 1, samples: [] }],
        });
      if (body.path.length === 3)
        return page({ trail: [...path, family], assets: narrowed ? [asset('orc', 'Orc')] : [asset('pig', 'Pig')] });
      return page({ trail: path, packs, categories: [{ ...family, count: narrowed ? 1 : 2 }] });
    }),
  );
  const router = renderAt(`/all/catalogue?browse=${category}&browse=lowpoly`, ['/all/catalogue']);
  expect(await screen.findByRole('button', { name: 'Kenney 3D, 2 assets' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
  const filters = screen.getByRole('dialog', { name: 'Filter' });
  fireEvent.click(within(filters).getByRole('checkbox', { name: 'mini-dungeon' }));
  fireEvent.click(within(filters).getByRole('button', { name: 'Apply filters' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kenney 3D, 1 assets' }));
  expect(await screen.findByRole('button', { name: 'Review Orc' })).toBeVisible();
  const returnTo = async (name: string) => {
    if (via === 'browser history') await act(() => router.navigate(-1));
    else fireEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumbs' })).getByRole('button', { name }));
  };
  await returnTo('Low Poly');
  expect(await screen.findByRole('button', { name: 'Kenney 3D, 1 assets' })).toBeVisible();
  await returnTo('Assets');
  expect(await screen.findByRole('button', { name: 'Audio, 1 assets' })).toBeVisible();
});

it('keeps the selected Pixel view when opening a family', async () => {
  const path = [
    { id: 'visual', label: 'Visual' },
    { id: 'pixel', label: 'Pixel' },
  ];
  const family = { id: 'pixel-family', label: 'Pixel family', count: 1, packs: 1, samples: [] };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.endsWith('/browser')) return Response.json(url.endsWith('/packs') ? { packs: [] } : []);
      const body = JSON.parse(String(init?.body)) as { path: string[]; view?: string };
      if (body.path.length < 3) return page({ trail: path.slice(0, body.path.length), categories: [family] });
      return page({ trail: [...path, family], assets: body.view === 'iso' ? [asset('iso', 'Isometric tree')] : [] });
    }),
  );
  renderAt('/all/catalogue?browse=visual&browse=pixel');
  const [isometric] = await screen.findAllByRole('button', { name: 'Isometric' });
  fireEvent.click(isometric!);
  fireEvent.click(await screen.findByRole('button', { name: 'Pixel Family, 1 assets' }));
  expect(await screen.findByRole('button', { name: 'Review Isometric tree' })).toBeVisible();
});

it('uses game approvals by default, exposes all three states and reallows a disliked asset', async () => {
  const assets = [asset('orc', 'Orc'), asset('goblin', 'Goblin'), asset('troll', 'Troll')];
  let disliked = [{ id: 'troll', at: '2026-12-11T18:00:00Z', note: 'Too big', source: 'Game assets' }];
  const approved = [{ id: 'orc' }];
  let received: unknown;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/v1/games/game') return Response.json({ id: 'game', title: 'Test game', canEdit: true });
      if (url.endsWith('/allowlist')) {
        if (init?.method === 'POST') {
          received = JSON.parse(String(init.body));
          disliked = [];
          approved.push({ id: 'troll' });
        }
        return Response.json({ assets: approved, dislikes: disliked });
      }
      if (!url.endsWith('/browser')) return Response.json(url.endsWith('/packs') ? { packs: [] } : []);
      const body = JSON.parse(String(init?.body)) as { allowed?: { ids: string[] } };
      return page({ assets: body.allowed ? assets.filter(({ id }) => body.allowed?.ids.includes(id)) : assets });
    }),
  );
  renderAt('/all/catalogue?game=game&browse=visual&browse=lowpoly&browse=kenney-3d&browse=monsters');
  expect(await screen.findByRole('button', { name: 'Review Orc, thumbs up' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Goblin/ })).toBeNull();
  fireEvent.click(screen.getByText('All assets'));
  expect(await screen.findByRole('button', { name: 'Review Goblin' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Review Troll, thumbs down, has a note' }));
  const review = within(screen.getByRole('dialog', { name: 'Troll' }));
  expect(review.getByRole('textbox', { name: 'Note' })).toHaveValue('Too big');
  fireEvent.click(review.getByRole('button', { name: 'Thumbs up' }));
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  await screen.findByRole('button', { name: 'Review Troll, thumbs up, has a note' });
  fireEvent.click(screen.getByRole('button', { name: 'Send 1 review to the agent' }));
  await screen.findByText('/g/game?mode=edit');
  expect(received).toEqual({ ids: ['troll'] });
});

it('restarts once when a cursor expires and can retry a later failure', async () => {
  let firstPages = 0;
  const next = vi.fn(() => new Response('{}', { status: 409 }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.endsWith('/browser')) return Response.json(url.endsWith('/packs') ? { packs: [] } : []);
      const { cursor } = JSON.parse(String(init?.body)) as { cursor?: string };
      if (cursor) return next();
      firstPages++;
      return page({ assets: [asset('orc', 'Orc')], nextCursor: `cursor-${firstPages}` });
    }),
  );
  renderAt('/all/catalogue?browse=visual');
  fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  await waitFor(() => expect(firstPages).toBe(2));
  fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible();
  expect(next).toHaveBeenCalledTimes(2);
  expect(firstPages).toBe(2);
});

function browseFromEditorVersion(branch: { id: string; name: string }, ownerId?: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/v1/games/game')
        return Response.json({ id: 'game', title: 'Test game', canEdit: true, ownerId });
      if (url.endsWith('/branches')) return Response.json([branch]);
      if (url.endsWith('/allowlist')) return Response.json({ assets: [{ id: 'orc' }] });
      if (url.endsWith('/browser')) return page({ assets: [asset('orc', 'Orc')] });
      return Response.json(url.endsWith('/packs') ? { packs: [] } : []);
    }),
  );
  return renderAt({ pathname: '/all/catalogue', state: { from: `/g/game?mode=edit&v=${branch.id}` } });
}

it('attaches assets to the main draft when the editor uses the main branch ID', async () => {
  browseFromEditorVersion({ id: 'b_main', name: 'main' });
  fireEvent.click(await screen.findByRole('button', { name: 'Select several' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Orc, thumbs up' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Attach to chat' }));
  expect(screen.getByText('/g/game?mode=edit&v=b_main')).toBeVisible();
  expect(readChatAssets(editorAssetDraftKey('game', 'main'))).toEqual([expect.objectContaining({ id: 'orc' })]);
  expect(useDock.getState().draft).toMatchObject({ gameId: 'game', branchId: 'main' });
});

it("offers no way to the private chat of somebody else's game (#3791)", async () => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  onTestFinished(() => void vi.unstubAllEnvs());
  browseFromEditorVersion({ id: 'b_main', name: 'main' }, 'someone-else');
  fireEvent.click(await screen.findByRole('button', { name: 'Select several' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Orc, thumbs up' }));
  expect(screen.getByRole('button', { name: 'Thumbs up on the selection' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Attach to chat' })).toBeNull();
  // The game keeps a rating and its note, so the asset opens as it does everywhere else.
  expect(screen.getByRole('button', { name: /^Review Orc/ })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Add a note to the selection' })).toBeVisible();
});

it('keeps manual asset actions and returns to the copy without opening chat', async () => {
  const { client } = browseFromEditorVersion({ id: 'v2', name: 'Preview' });
  fireEvent.click(await screen.findByRole('button', { name: 'Select several' }));
  const tile = await screen.findByRole('checkbox', { name: 'Select Orc, thumbs up' });
  await waitFor(() => expect(client.getQueryState(['games', 'game', 'branches'])?.status).toBe('success'));
  fireEvent.click(tile);
  expect(screen.getByRole('button', { name: 'Thumbs up on the selection' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Attach to chat' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('/g/game?mode=edit&v=v2')).toBeVisible();
  expect(readChatAssets(editorAssetDraftKey('game', 'v2'))).toEqual([]);
  expect(useDock.getState().draft).toBeUndefined();
});

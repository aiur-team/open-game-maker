import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { editorAssetDraftKey, readChatAssets, resetChatAssetDrafts } from '../../features/build-chat/asset-draft';
import { useDock } from '../../features/build-chat/dock';
import { CatalogueScreen } from './CatalogueScreen';

afterEach(() => {
  vi.unstubAllGlobals();
  resetChatAssetDrafts();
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
function renderAt(url: string | { pathname: string; state: unknown }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function View() {
    const location = useLocation();
    return location.pathname === '/all/catalogue' ? (
      <CatalogueScreen />
    ) : (
      <div>{location.pathname + location.search}</div>
    );
  }
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <View />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}
const page = (value: object = {}) =>
  Response.json({ categories: [], assets: [], trail: [], packs: {}, nextCursor: null, ...value });

it('drills through look and family before the asset category, then follows the breadcrumb back', async () => {
  const nodes = [
    ['visual', 'Visual'],
    ['lowpoly', 'Low poly'],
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
  expect(await screen.findByRole('button', { name: 'Orc' })).toBeVisible();
  expect(requests).toContainEqual(nodes.map(([id]) => id));
  const breadcrumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }));
  fireEvent.click(breadcrumbs.getByRole('button', { name: 'Low poly' }));
  expect(await screen.findByRole('button', { name: 'Kenney 3D, 1 assets' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('/all?sort=recent')).toBeVisible();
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
  expect(await screen.findByRole('button', { name: 'Orc, Allowed' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Goblin/ })).toBeNull();
  fireEvent.click(screen.getByText('All assets'));
  expect(await screen.findByRole('button', { name: 'Goblin, Not yet allowed' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Troll, Disliked' }));
  expect(screen.getByText('Too big')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
  expect(await screen.findByRole('button', { name: 'Troll, Allowed' })).toBeVisible();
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

function browseFromEditorVersion(branch: { id: string; name: string }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/v1/games/game') return Response.json({ id: 'game', title: 'Test game', canEdit: true });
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
  fireEvent.click(await screen.findByRole('button', { name: 'Orc, Allowed' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add a note to the selection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.getByText('/g/game?mode=edit&v=b_main')).toBeVisible();
  expect(readChatAssets(editorAssetDraftKey('game', 'main'))).toEqual([expect.objectContaining({ id: 'orc' })]);
  expect(useDock.getState().draft).toMatchObject({ gameId: 'game', branchId: 'main' });
});

it('keeps manual asset actions and returns to the copy without opening chat', async () => {
  const client = browseFromEditorVersion({ id: 'v2', name: 'Preview' });
  const tile = await screen.findByRole('button', { name: 'Orc, Allowed' });
  await waitFor(() => expect(client.getQueryState(['games', 'game', 'branches'])?.status).toBe('success'));
  fireEvent.click(tile);
  expect(screen.getByRole('button', { name: 'Allow the selection' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Add a note to the selection' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Attach to chat' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('/g/game?mode=edit&v=v2')).toBeVisible();
  expect(readChatAssets(editorAssetDraftKey('game', 'v2'))).toEqual([]);
  expect(useDock.getState().draft).toBeUndefined();
});

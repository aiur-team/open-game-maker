import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AssetBrowser } from './AssetBrowser';

const session = vi.hoisted(() => ({ signedIn: true }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: session.signedIn ? { user: { id: 'creator' } } : null, isPending: false }),
}));

const route = '/api/v1/games/game/assets/taxonomy';
const source = `${route}/thumbnails/${'a'.repeat(64)}`;
const density = `${route}/thumbnails/${'b'.repeat(64)}`;
const sample = '/api/catalog/media/legacy-image.webp';
const globalRoute = '/api/catalog/taxonomy/thumbnails';
const family = 'SSI (SmallScaleInt), 1 assets';
const categories = [
  {
    id: 'smallscaleint',
    label: 'SSI (SmallScaleInt)',
    count: 1,
    packs: 1,
    samples: [
      {
        id: 'ssi/tree',
        title: 'Tree',
        kind: 'sprite',
        pack: { id: 'forest', title: 'Forest' },
        license: 'CC0',
        rights: { uses: ['in-game'] },
        previews: { thumb: sample },
      },
    ],
  },
];

const thumbs = (scope: string) =>
  Response.json({
    version: 1,
    scope,
    nodes: [
      {
        id: 'visual',
        children: [
          {
            id: 'pixel-art',
            children: [{ id: 'smallscaleint', children: [], thumbnail: { url: source, url2x: density } }],
          },
        ],
      },
    ],
  });

function fixture(taxonomy: (scope: string) => Promise<Response> | Response = thumbs) {
  const requests: string[] = [];
  const globalRequests: string[] = [];
  const views: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, request?: RequestInit) => {
      const url = new URL(input, 'https://ogm.invalid');
      if (url.pathname === route) {
        requests.push(url.search);
        return taxonomy(url.searchParams.get('scope') ?? '');
      }
      if (url.pathname === globalRoute) {
        globalRequests.push(url.pathname);
        return new Response(null, { status: 403 });
      }
      if (url.pathname.endsWith('/allowlist')) return Response.json({ assets: [{ id: 'ssi/tree' }] });
      if (url.pathname.endsWith('/packs')) return Response.json({ packs: [] });
      if (url.pathname.endsWith('/browser')) {
        const body = JSON.parse(String(request?.body)) as { view?: string };
        if (body.view) views.push(body.view);
        return Response.json({ categories, assets: [], packs: {}, trail: [], nextCursor: null });
      }
      return Response.json([]);
    }),
  );
  return { requests, globalRequests, views };
}

function renderBrowser(game = true) {
  const client = new QueryClient();
  return {
    ...render(
      <QueryClientProvider client={client}>
        <AssetBrowser game={game ? { id: 'game', name: 'Dusk Helm' } : undefined} initialPath={['visual', 'pixel']} />
      </QueryClientProvider>,
    ),
    client,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  session.signedIn = true;
});

it('loads game-scoped thumbnail art without starting the legacy image, and keeps it across view changes', async () => {
  let release: (() => void) | undefined;
  const waitForTaxonomy = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { requests, views } = fixture(async (scope) => {
    if (scope === 'allowed') await waitForTaxonomy;
    return thumbs(scope);
  });
  renderBrowser();
  const category = await screen.findByRole('button', { name: family }, { timeout: 5000 });
  expect(requests).toEqual(['?scope=allowed']);
  expect(category.querySelector('img')).toBeNull();
  release?.();
  await waitFor(() => expect(category.querySelector('img')).toHaveAttribute('src', source));
  expect(category.querySelector('img')).toHaveAttribute('srcset', `${source} 1x, ${density} 2x`);
  fireEvent.click(
    within(screen.getByRole('complementary', { name: 'Asset filters' })).getByRole('button', { name: 'Isometric' }),
  );
  await waitFor(() => expect(views).toContain('iso'));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: family }).querySelector('img')).toHaveAttribute('src', source),
  );
  expect(requests).toEqual(['?scope=allowed']);
  fireEvent.click(screen.getByRole('button', { name: 'All assets' }));
  await waitFor(() => expect(requests).toEqual(['?scope=allowed', '?scope=all']));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: family }).querySelector('img')).toHaveAttribute('src', source),
  );
});

it('uses sample art for a denied catalogue cover and avoids protected requests while signed out', async () => {
  const { requests, globalRequests } = fixture();
  const browser = renderBrowser(false);
  const category = await screen.findByRole('button', { name: family });
  await waitFor(() => expect(category.querySelector('img')).toHaveAttribute('src', sample));
  expect(globalRequests).toEqual([globalRoute]);
  expect(requests).toEqual([]);
  browser.unmount();
  session.signedIn = false;
  for (const game of [false, true]) {
    const { requests, globalRequests } = fixture();
    const signedOut = renderBrowser(game);
    expect((await screen.findByRole('button', { name: family })).querySelector('img')).toHaveAttribute('src', sample);
    expect(requests).toEqual([]);
    expect(globalRequests).toEqual([]);
    signedOut.unmount();
  }
});

it('uses the browser sample when the protected tree is denied', async () => {
  const { requests } = fixture(() => new Response(null, { status: 403 }));
  renderBrowser();
  const category = await screen.findByRole('button', { name: family });
  await waitFor(() => expect(category.querySelector('img')).toHaveAttribute('src', sample));
  expect(requests).toEqual(['?scope=allowed']);
});

it('retains covers on temporary errors but clears them after access is denied', async () => {
  let status = 0;
  fixture((scope) => (status ? new Response(null, { status }) : thumbs(scope)));
  const { client } = renderBrowser();
  const category = await screen.findByRole('button', { name: family });
  await waitFor(() => expect(category.querySelector('img')).toHaveAttribute('src', source));
  const refresh = () =>
    act(async () => {
      await client.invalidateQueries({ queryKey: ['asset-browser-thumbnails'] });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  status = 503;
  await refresh();
  expect(category.querySelector('img')).toHaveAttribute('src', source);
  for (const denial of [401, 403, 404]) {
    status = denial;
    await refresh();
    expect(category.querySelector('img')).toHaveAttribute('src', sample);
    status = 503;
    await refresh();
    expect(category.querySelector('img')).toHaveAttribute('src', sample);
    status = 0;
    await refresh();
    expect(category.querySelector('img')).toHaveAttribute('src', source);
  }
});

it('clears cached game covers in both scopes when access is revoked', async () => {
  let status = 0;
  fixture((scope) => (status ? new Response(null, { status }) : thumbs(scope)));
  const { client } = renderBrowser();
  const otherKey = ['asset-browser-thumbnails', 'creator', 'other-game', 'all'];
  const otherCover = { version: 1, scope: 'all', nodes: [] };
  client.setQueryData(otherKey, otherCover);
  const category = () => screen.getByRole('button', { name: family });
  await waitFor(() => expect(category().querySelector('img')).toHaveAttribute('src', source));
  fireEvent.click(screen.getByRole('button', { name: 'All assets' }));
  await waitFor(() => expect(category().querySelector('img')).toHaveAttribute('src', source));
  fireEvent.click(screen.getByRole('button', { name: 'Allowed' }));
  status = 403;
  await act(async () => {
    await client.invalidateQueries({
      queryKey: ['asset-browser-thumbnails', 'creator', 'game', 'allowed'],
      exact: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  await waitFor(() => expect(category().querySelector('img')).toHaveAttribute('src', sample));
  expect(client.getQueryData(otherKey)).toEqual(otherCover);
  status = 503;
  fireEvent.click(screen.getByRole('button', { name: 'All assets' }));
  await waitFor(() => expect(category().querySelector('img')).toHaveAttribute('src', sample));
  status = 401;
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['asset-browser-thumbnails', 'creator', 'game', 'all'], exact: true });
  });
  expect(client.getQueryData(otherKey)).toBeNull();
});

it('uses signed-in catalogue cover art without requiring a game', async () => {
  const globalSource = `${globalRoute}/${'c'.repeat(64)}`;
  let status = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input === globalRoute)
        return status
          ? new Response(null, { status })
          : Response.json({
              version: 1,
              thumbnails: {
                '["visual","pixel-art","smallscaleint"]': { url: globalSource, url2x: globalSource },
              },
            });
      if (input.endsWith('/browser'))
        return Response.json({ categories, assets: [], packs: {}, trail: [], nextCursor: null });
      return Response.json({ packs: [] });
    }),
  );
  const { client } = renderBrowser(false);
  const category = await screen.findByRole('button', { name: family });
  await waitFor(() => expect(category.querySelector('img')).toHaveAttribute('src', globalSource));
  const refresh = () =>
    act(async () => {
      await client.invalidateQueries({ queryKey: ['asset-browser-thumbnails'] });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  status = 403;
  await refresh();
  expect(category.querySelector('img')).toHaveAttribute('src', sample);
  status = 503;
  await refresh();
  expect(category.querySelector('img')).toHaveAttribute('src', sample);
  status = 0;
  await refresh();
  expect(category.querySelector('img')).toHaveAttribute('src', globalSource);
  fireEvent.error(category.querySelector('img')!);
  expect(category.querySelector('img')).toHaveAttribute('src', sample);
});

it.each([false, true])('reconciles %s whole-album selection across navigation and refresh', async (wholeAlbum) => {
  const musicPath = ['audio', 'music', 'chiptune'];
  const track = (id: string) => ({
    id,
    title: id,
    kind: 'music',
    pack: { id: 'chip', title: 'Chip Album' },
    rights: { uses: ['in-game'] },
    previews: {},
  });
  let generation = 'first';
  let currentTrack = 'old';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, request?: RequestInit) => {
      if (!input.endsWith('/browser')) return Response.json({ packs: [] });
      const body = JSON.parse(String(request?.body)) as { path: string[]; packs?: string[] };
      const assets =
        body.path.length !== 3
          ? []
          : body.packs?.includes('chip')
            ? [track(currentTrack), track('fixed')]
            : [track(currentTrack)];
      return Response.json({ assets, generation, packs: { chip: 2 }, categories: [], trail: [], nextCursor: null });
    }),
  );
  const client = new QueryClient();
  const onSelectionChange = vi.fn();
  const onPathChange = vi.fn();
  const browser = (path: string[]) => (
    <QueryClientProvider client={client}>
      <AssetBrowser initialPath={path} onPathChange={onPathChange} onSelectionChange={onSelectionChange} />
    </QueryClientProvider>
  );
  const { rerender } = render(browser(musicPath));
  fireEvent.click(screen.getByRole('button', { name: 'Select several' }));
  const album = () => screen.findByRole('checkbox', { name: 'Select all of Chip Album' });
  if (wholeAlbum) fireEvent.click(await album());
  else fireEvent.click(await screen.findByRole('checkbox', { name: 'Select old' }));
  const pressed = wholeAlbum ? 'true' : 'mixed';
  await waitFor(async () => expect(await album()).toHaveAttribute('aria-checked', pressed));
  rerender(browser(['audio']));
  await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Select all of Chip Album' })).toBeNull());
  rerender(browser(musicPath));
  expect(await album()).toHaveAttribute('aria-checked', pressed);

  generation = 'second';
  currentTrack = 'new';
  await client.invalidateQueries({ queryKey: ['asset-browser'] });
  await screen.findByRole('checkbox', { name: 'Select new' });
  expect(await album()).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(await album());
  await waitFor(() =>
    expect(onSelectionChange).toHaveBeenLastCalledWith([
      ...(wholeAlbum
        ? [expect.objectContaining({ id: 'fixed' }), expect.objectContaining({ id: 'new' })]
        : [expect.objectContaining({ id: 'new' }), expect.objectContaining({ id: 'fixed' })]),
    ]),
  );
});

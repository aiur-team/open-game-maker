import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  const views: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, request?: RequestInit) => {
      const url = new URL(input, 'https://ogm.invalid');
      if (url.pathname === route) {
        requests.push(url.search);
        return taxonomy(url.searchParams.get('scope') ?? '');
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
  return { requests, views };
}

function renderBrowser(game = true) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssetBrowser game={game ? { id: 'game', name: 'Dusk Helm' } : undefined} initialPath={['visual', 'pixel']} />
    </QueryClientProvider>,
  );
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
  const category = await screen.findByRole('button', { name: family });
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

it.each([false, true])(
  'uses local sample art without a protected request when game=%s and a context is missing',
  async (game) => {
    session.signedIn = !game;
    const { requests } = fixture();
    renderBrowser(game);
    const category = await screen.findByRole('button', { name: family });
    expect(category.querySelector('img')).toHaveAttribute('src', sample);
    expect(requests).toEqual([]);
  },
);

it('uses the browser sample when the protected tree is denied', async () => {
  const { requests } = fixture(() => new Response(null, { status: 403 }));
  renderBrowser();
  const category = await screen.findByRole('button', { name: family });
  await waitFor(() => expect(category.querySelector('img')).toHaveAttribute('src', sample));
  expect(requests).toEqual(['?scope=allowed']);
});

import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';

import { installAuthRoutes } from '../fixtures/auth-routes';

// The approved board's own five characters (docs/design/ux-canvas/project/ABCatalogueFilters.dc.html).
const characters = [
  ['ssi-knight-hd', 'Knight', 'hd-knight', 'SSI 2D HD Character Knight', '0f39ec62dbeca3a9f7e3dc1a6555ae49'],
  ['ssi-player', 'Player', 'tileset', 'SSI Fantasy Tileset Isometric', '5e13d91aba568994ed4a0c4657ed2c51'],
  ['ssi-knight2d', 'Knight', 'knight', 'SSI 2D Character Knight', '62744318cc9e5f96146b4960a68e452a'],
  ['ssi-spearman', 'Spearman', 'pack-2', 'SSI 2D Character Pack 2', '2f990f2e76e5e08942d756e1a93294e8'],
  ['ssi-shaman', 'Shaman', 'pack-2', 'SSI 2D Character Pack 2', 'be6decd04f7619f238e27410fe00f9cd'],
] as const;
const assets = characters.map(([id, title, pack, packTitle, blob]) => ({
  id,
  title,
  kind: 'sprite',
  pack: { id: pack, title: packTitle },
  license: 'In-game',
  rights: { uses: ['in-game'], attribution: null },
  previews: { thumb: `/api/catalog/assets/${blob}/media/tile` },
}));
const siblings = ['Characters', 'Monsters', 'Environment', 'Items'];
const trail = [
  { id: 'visual', label: 'Visual' },
  { id: 'pixel', label: 'Pixel art' },
  { id: 'smallscaleint', label: 'SSI' },
  { id: 'characters', label: 'Characters' },
];
export const catalogue = `/all/catalogue?${trail.map(({ id }) => `browse=${id}`).join('&')}`;

/** The catalogue's Characters, with five of them from four packs. */
export async function installCatalogue(page: Page, { chatBar = false, copies = 1 } = {}) {
  const all = Array.from({ length: copies }, (_, copy) =>
    copy ? assets.map((asset) => ({ ...asset, id: `${asset.id}-${copy}` })) : assets,
  ).flat();
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
  if (!chatBar) await page.route('**/api/v1/me/executor/thread', (route) => route.fulfill({ status: 404, json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/catalog/packs', (route) =>
    route.fulfill({ json: { packs: [...new Map(assets.map(({ pack }) => [pack.id, pack])).values()] } }),
  );
  await page.route('**/api/catalog/style-families', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/catalog/assets/*/media/tile', (route) => {
    const blob = new URL(route.request().url()).pathname.split('/').at(-3)!;
    return route.fulfill({
      path: fileURLToPath(new URL(`../../../../docs/design/ux-canvas/_blob/${blob}`, import.meta.url)),
      contentType: characters[3][4] === blob ? 'image/webp' : 'image/png',
    });
  });
  // Answers as the catalogue API does: packs narrow the assets, the counts and the facets together.
  await page.route('**/api/catalog/browser', (route) => {
    const { path, packs, facetsOnly } = route.request().postDataJSON() as {
      path: string[];
      packs?: string[];
      facetsOnly?: boolean;
    };
    const matches = all.filter(({ pack }) => !packs || packs.includes(pack.id));
    const counts: Record<string, number> = {};
    for (const { pack } of matches) counts[pack.id] = (counts[pack.id] ?? 0) + 1;
    const leaf = path.length === trail.length;
    return route.fulfill({
      json: {
        trail: trail.slice(0, path.length),
        categories: leaf
          ? []
          : siblings.map((label) => ({ id: label.toLowerCase(), label, count: 1, packs: 1, samples: [] })),
        assets: leaf && !facetsOnly ? matches : [],
        packs: counts,
        nextCursor: null,
      },
    });
  });
}

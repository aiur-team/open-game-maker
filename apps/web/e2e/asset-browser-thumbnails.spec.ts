import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';

const tree = '/api/v1/games/game/assets/taxonomy';
const pixels = new Map([
  ['a'.repeat(64), 256],
  ['b'.repeat(64), 512],
]);
const protectedUrl = (digest: string) => `${tree}/thumbnails/${digest}`;
const thumbnail = { url: protectedUrl('a'.repeat(64)), url2x: protectedUrl('b'.repeat(64)) };
const fallback = '/api/catalog/style-sets/smallscaleint/poster';
const deniedFallback = '/api/catalog/private/other-set/preview.webp';
const categoryName = 'SSI (SmallScaleInt), 1 assets';
const browse = 'browse=visual&browse=pixel';

test.use({ serviceWorkers: 'block' });

for (const density of [1, 2]) {
  test.describe(`taxonomy thumbnail at ${density}x`, () => {
    test.use({
      deviceScaleFactor: density,
      viewport: density === 1 ? { width: 1440, height: 900 } : { width: 390, height: 844 },
    });

    test('uses the actual responsive source and falls back when the protected image is denied', async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'this test selects its own viewport and density');
      const { requests, views, releaseTree } = await installThumbnailRoutes(page);
      await page.goto(`/all/catalogue?game=game&${browse}`, { waitUntil: 'domcontentloaded' });
      const category = page.getByRole('button', { name: categoryName });
      await expect(category).toBeVisible();
      const footprint = await category.boundingBox();
      expect(footprint).not.toBeNull();
      await expect(category.locator('img')).toHaveCount(0);
      expect(requests).not.toContain(fallback);
      releaseTree();

      const art = category.locator('img');
      await expect(art).toHaveAttribute('srcset', `${thumbnail.url} 1x, ${thumbnail.url2x} 2x`);
      await art.scrollIntoViewIfNeeded();
      await expect
        .poll(() =>
          art.evaluate((image: HTMLImageElement) => (image.currentSrc ? new URL(image.currentSrc).pathname : '')),
        )
        .toBe(density === 1 ? thumbnail.url : thumbnail.url2x);
      await expect.poll(() => art.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(256);
      await expect(art).toHaveCSS('object-fit', 'cover');
      expect(await category.boundingBox()).toMatchObject({ width: footprint!.width, height: footprint!.height });
      const denied = page.getByRole('button', { name: 'Other Set, 1 assets' }).locator('img');
      await expect(denied).toHaveAttribute('src', deniedFallback);
      expect(requests).toContain(protectedUrl((density === 1 ? 'c' : 'd').repeat(64)));
      expect(requests).not.toContain(fallback);

      await page.getByRole('button', { name: 'Isometric' }).click();
      await expect.poll(() => views.at(-1)).toBe('iso');
      await expect(category.locator('img')).toHaveAttribute('srcset', `${thumbnail.url} 1x, ${thumbnail.url2x} 2x`);
      expect(requests.filter((path) => path === tree)).toHaveLength(1);
      expect(requests).not.toContain(fallback);
    });
  });
}

test('uses the stock catalogue art without requesting a protected tree in a global browse', async ({ page }) => {
  const { requests } = await installThumbnailRoutes(page);
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/api/catalog/browser') && response.ok()),
    page.goto(`/all/catalogue?${browse}`, { waitUntil: 'domcontentloaded' }),
  ]);
  await expect(page.getByRole('button', { name: categoryName }).locator('img')).toHaveAttribute('src', fallback);
  expect(requests).not.toContain(tree);
});

async function installThumbnailRoutes(page: Page) {
  const requests: string[] = [];
  const views: string[] = [];
  let releaseTree = () => {};
  const treeReady = new Promise<void>((resolve) => {
    releaseTree = resolve;
  });
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/games/game', (route) =>
    route.fulfill({ json: { id: 'game', title: 'Dusk Helm', canEdit: true } }),
  );
  await page.route('**/api/v1/games/game/assets/allowlist', (route) =>
    route.fulfill({ json: { assets: [{ id: 'test/tree' }] } }),
  );
  await page.route(`**${tree}?scope=*`, async (route) => {
    requests.push(tree);
    await treeReady;
    await route.fulfill({
      json: {
        version: 1,
        scope: new URL(route.request().url()).searchParams.get('scope'),
        nodes: [
          {
            id: 'visual',
            children: [
              {
                id: 'pixel-art',
                children: [
                  { id: 'smallscaleint', children: [], thumbnail },
                  {
                    id: 'other-set',
                    children: [],
                    thumbnail: { url: protectedUrl('c'.repeat(64)), url2x: protectedUrl('d'.repeat(64)) },
                  },
                ],
              },
            ],
          },
        ],
      },
    });
  });
  await page.route(`**${tree}/thumbnails/*`, (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    const width = pixels.get(path.split('/').at(-1) ?? '');
    return width
      ? route.fulfill({ contentType: 'image/svg+xml', body: square(width) })
      : route.fulfill({ status: 403 });
  });
  await page.route('**/api/catalog/packs', (route) => route.fulfill({ json: { packs: [] } }));
  await page.route('**/api/catalog/style-families', (route) =>
    route.fulfill({
      json: [
        {
          id: 'pixel-art',
          packs: [],
          sets: [{ id: 'smallscaleint', packs: [], showcase: { stops: [{ tileFallbackUrl: fallback }] } }],
        },
      ],
    }),
  );
  await page.route('**/api/catalog/browser', (route) => {
    const { view } = route.request().postDataJSON() as { view?: string };
    if (view) views.push(view);
    return route.fulfill({
      json: {
        assets: [],
        categories: [
          { id: 'smallscaleint', label: 'SSI (SmallScaleInt)', count: 1, packs: 1, samples: [] },
          {
            id: 'other-set',
            label: 'Other set',
            count: 1,
            packs: 1,
            samples: [
              {
                id: 'test/tree',
                title: 'Tree',
                kind: 'sprite',
                pack: { id: 'forest', title: 'Forest' },
                license: 'CC0',
                rights: { uses: ['in-game'] },
                previews: { thumb: deniedFallback },
              },
            ],
          },
        ],
        trail: [
          { id: 'visual', label: 'Visual' },
          { id: 'pixel', label: 'Pixel art' },
        ],
        packs: {},
        nextCursor: null,
      },
    });
  });
  for (const source of [fallback, deniedFallback]) {
    await page.route(`**${source}`, (route) => {
      requests.push(source);
      return route.fulfill({ contentType: 'image/svg+xml', body: square(256) });
    });
  }
  return { requests, views, releaseTree };
}

function square(width: number) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width}"><rect width="100%" height="100%" fill="green" /></svg>`;
}

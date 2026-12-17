import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

type Pack = { id: string; name: string; thumbnailId: string | null; aiGenerated: boolean };
type Family = { id: string; packs: Pack[]; sets: { packs: Pack[] }[] };

const art = [
  {
    family: 'isometric-2d',
    branch: 'pixel-art',
    pack: 'smallscaleint-knight',
    id: 'a',
    file: 'ea050f349c381e13fd18f91eef34fe1c',
    mime: 'image/jpeg',
  },
  {
    family: 'pixel-art',
    branch: 'pixel-art',
    pack: 'pixel-town',
    id: 'b',
    file: '809544ab3918ea74706c715480763b72',
    mime: 'image/png',
  },
  {
    family: 'chunky-low-poly',
    branch: 'low-poly',
    pack: 'chunky',
    id: 'c',
    file: '7bf7f1b74ce8842e594ea7e98e34007a',
    mime: 'image/png',
  },
  {
    family: 'flat-cartoon',
    branch: '2d',
    pack: 'flat-pack',
    id: 'd',
    file: 'a131695640ad1f3d6bef0ab38ad78371',
    mime: 'image/jpeg',
  },
  {
    family: 'sketch',
    branch: '2d',
    pack: 'sketch-pack',
    id: 'e',
    file: '951704ea5396212aaf4a733f08f22ece',
    mime: 'image/jpeg',
  },
];

async function installLookRoutes(page: Page, hasArt: () => boolean) {
  const families = JSON.parse(
    readFileSync(new URL('./fixtures/style-families.json', import.meta.url), 'utf8'),
  ) as Family[];
  for (const family of families) {
    const entry = art.find((item) => item.family === family.id);
    for (const set of family.sets) for (const pack of set.packs) pack.thumbnailId = null;
    if (entry && !family.sets.length) {
      family.packs = [{ id: entry.pack, name: entry.pack, thumbnailId: null, aiGenerated: false }];
    }
  }
  await page.route('**/api/catalog/style-families', (route) => route.fulfill({ json: families }));
  await page.route('**/api/catalog/usage?*', (route) => route.fulfill({ json: { count: 2 } }));
  await page.route('**/api/catalog/taxonomy/thumbnails', (route) =>
    route.fulfill({
      json: {
        version: 1,
        thumbnails: hasArt()
          ? Object.fromEntries(
              art.map(({ branch, pack, id }) => [
                JSON.stringify(['visual', branch, 'artist', 'environment', pack]),
                { url: `/api/catalog/taxonomy/thumbnails/${id.repeat(64)}` },
              ]),
            )
          : {},
      },
    }),
  );
  await page.route('**/api/catalog/taxonomy/thumbnails/*', (route) => {
    const digest = new URL(route.request().url()).pathname.split('/').at(-1);
    const entry = art.find(({ id }) => digest === id.repeat(64));
    if (!entry || !hasArt()) return route.fulfill({ status: 404 });
    return route.fulfill({
      path: new URL(`../../../docs/design/ux-canvas/_blob/${entry.file}`, import.meta.url).pathname,
      contentType: entry.mime,
    });
  });
}

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`Look shows catalogue art, pack counts and fallbacks at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'this test sets the viewport');
    await page.setViewportSize(viewport);
    await page.route('**/*', (route) => {
      const hostname = new URL(route.request().url()).hostname;
      return hostname === '127.0.0.1' || hostname === 'localhost' ? route.fallback() : route.abort();
    });
    await installAuthRoutes(page, { signedIn: true, github: 'kim' });
    await installNewRoutes(page);
    let available = true;
    await installLookRoutes(page, () => available);
    await page.goto('/new?step=family');
    await expect(page.getByRole('heading', { name: 'Look' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back' })).toBeVisible();
    await expect(page.locator('.app-chrome > .studio-scroll-edge')).toBeHidden();
    const tiles = page.locator('[data-style-family]');
    await expect(tiles).toHaveCount(5);
    await expect(tiles.locator('img')).toHaveCount(5);
    await expect
      .poll(() =>
        tiles
          .locator('img')
          .evaluateAll((images) => images.every((image) => (image as HTMLImageElement).naturalWidth > 0)),
      )
      .toBe(true);
    for (const entry of art) {
      await expect(page.locator(`[data-style-family="${entry.family}"] img`)).toHaveAttribute(
        'src',
        `/api/catalog/taxonomy/thumbnails/${entry.id.repeat(64)}`,
      );
    }
    const iso = page.getByRole('button', { name: 'Isometric' });
    await expect(iso).toHaveAccessibleDescription('1 pack');
    await expect(iso.getByLabel('1 pack')).toHaveClass('catalogue-used');
    await expect(iso.locator('.catalogue-used')).toHaveCount(1);
    await expect(iso.locator('.ogm-adjust-drill-count')).toHaveCount(0);
    await expect(iso.getByLabel('Used in 2 games')).toHaveCount(0);
    await expect(page.getByRole('switch', { name: /AI-generated/i })).toHaveCount(0);
    await info.attach(`look-art-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    if (viewport.width === 1440) {
      await page.locator('.new-game-body').evaluate((body) => {
        body.scrollTop = body.scrollHeight;
      });
      await info.attach(`look-art-scrolled-${viewport.width}x${viewport.height}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    }

    await iso.click();
    await page.getByRole('button', { name: 'Select SmallScaleInt' }).click();
    await expect(iso).toHaveAttribute('aria-pressed', 'true');
    await info.attach(`look-selected-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    available = false;
    await page.reload();
    await expect(tiles).toHaveCount(5);
    await expect(tiles.locator('img')).toHaveCount(0);
    await expect(tiles.locator('.ogm-option-icon > .icon')).toHaveCount(5);
    await expect(page.getByRole('button', { name: 'Isometric' })).toHaveAccessibleDescription('1 pack');
    await info.attach(`look-placeholder-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}

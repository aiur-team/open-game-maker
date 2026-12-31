import { expect, test, type Locator, type Route } from '@playwright/test';
import sharp from 'sharp';

import { installAuthRoutes } from './fixtures/auth-routes';

// #3706: the asset page's board is dark in every theme, so the light themes' dark ink made its title unreadable.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', deviceScaleFactor: 1 });

const ASSET = {
  id: 'forest:oak',
  title: 'Old oak',
  kind: 'sprite',
  pack: { id: 'forest', title: 'Forest Pack' },
  license: 'CC0',
  rights: { uses: ['game'], attribution: null },
  aiGenerated: false,
  usedIn: [],
  previews: { thumb: '/api/catalog/media/oak.svg' },
};
const IMAGE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="520" height="600"><rect width="520" height="600" fill="#a33"/></svg>';
const json = (route: Route, body: unknown) =>
  route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });

/* A map's picture fills the page behind the title; every other asset has the board's ground there. */
for (const [theme, kind] of ['dark', 'light', 'prism'].flatMap((name) =>
  ['sprite', 'map'].map((k) => [name, k] as const),
))
  test(`a ${kind} page's title can be read in the ${theme} theme`, async ({ page }, info) => {
    await page.setViewportSize(
      info.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    );
    await page.addInitScript((saved) => localStorage.setItem('ogm.theme', saved), theme);
    await installAuthRoutes(page, { signedIn: true });
    await page.route('**/api/catalog/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/catalog/media/oak.svg') return route.fulfill({ contentType: 'image/svg+xml', body: IMAGE });
      return json(route, { ...ASSET, kind });
    });
    await page.goto(`/all/catalogue/asset/${encodeURIComponent(ASSET.id)}`);
    await expect(page.locator('html')).toHaveAttribute('data-ogm-theme', theme);
    const header = page.locator('.ogm-catalogue-detail-header');
    await expect(header.getByRole('heading', { name: ASSET.title })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await contrast(header.locator('h1'))).toBeGreaterThanOrEqual(4.5);
    /* A map's page has no pack line. */
    if (kind !== 'map') expect(await contrast(header.locator('.sub'))).toBeGreaterThanOrEqual(4.5);
  });

// #4815: a fade as wide as the column or the padded page showed its two ends as straight edges on the glow.
for (const [name, address, header] of [
  ['asset page', `/all/catalogue/asset/${encodeURIComponent(ASSET.id)}`, '.ogm-catalogue-detail-header'],
  ['Catalogue', '/all/catalogue', '.catalogue-header'],
] as const)
  test(`the fade behind the header of the ${name} runs across the window`, async ({ page }) => {
    await installAuthRoutes(page, { signedIn: true });
    await page.route('**/api/catalog/**', (route) =>
      json(
        route,
        route.request().url().includes('/asset') ? ASSET : { trail: [], categories: [], packs: {}, assets: [] },
      ),
    );
    await page.goto(address);
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      const ends = await page.locator(header).evaluate((element) => {
        const { left, right } = element.getBoundingClientRect();
        const fade = getComputedStyle(element, '::before');
        return [left + parseFloat(fade.left), right - parseFloat(fade.right)];
      });
      expect(ends[0]).toBeLessThanOrEqual(0);
      expect(ends[1]).toBeGreaterThanOrEqual(width);
    }
    // It adds no way to scroll sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
  });

/** The text's colour against the least favourable pixel painted behind it (WCAG 2 contrast). */
async function contrast(text: Locator) {
  const ink = await text.evaluate((element) =>
    getComputedStyle(element)
      .color.match(/[\d.]+/g)!
      .map(Number),
  );
  const box = (await text.boundingBox())!;
  await text.evaluate((element) => (element.style.visibility = 'hidden'));
  const pixels = await sharp(await text.page().screenshot({ clip: box, animations: 'disabled' }))
    .removeAlpha()
    .raw()
    .toBuffer();
  await text.evaluate((element) => (element.style.visibility = ''));
  const luminance = (rgb: number[]) =>
    rgb
      .slice(0, 3)
      .map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4))
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
  const front = luminance(ink) + 0.05;
  let least = Infinity;
  for (let index = 0; index < pixels.length; index += 3) {
    const back = luminance([...pixels.subarray(index, index + 3)]) + 0.05;
    least = Math.min(least, Math.max(front, back) / Math.min(front, back));
  }
  return least;
}

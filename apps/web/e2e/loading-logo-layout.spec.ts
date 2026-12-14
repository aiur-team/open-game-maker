import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import sharp from 'sharp';

test('keeps a tall optimized logo centered above the progress bar in landscape', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const css = readFileSync(new URL('../src/routes/game/game.css', import.meta.url), 'utf8');
  await page.setContent(`
    <style>html, body { margin: 0; width: 100%; height: 100%; } ${css}</style>
    <div class="game-loading-layer">
      <div class="game-loading-glass">
        <div class="game-loading-logo-area">
          <picture class="game-display-picture">
            <img class="game-loading-logo" width="854" height="1141" alt="" />
          </picture>
        </div>
        <div class="game-loading-progress"></div>
      </div>
    </div>
  `);
  const area = await page.locator('.game-loading-logo-area').boundingBox();
  const logo = await page.locator('.game-loading-logo').boundingBox();
  const progress = await page.locator('.game-loading-progress').boundingBox();
  expect(area).not.toBeNull();
  expect(logo).not.toBeNull();
  expect(progress).not.toBeNull();
  expect(logo!.y).toBeGreaterThanOrEqual(area!.y);
  expect(logo!.y + logo!.height).toBeLessThanOrEqual(progress!.y);
  expect(Math.abs(logo!.y + logo!.height / 2 - (area!.y + area!.height / 2))).toBeLessThan(1);
});

for (const [name, width, height] of [
  ['landscape fallback', 1600, 900],
  ['mismatched portrait', 800, 1000],
] as const) {
  test(`contains ${name} over a dark fill on a phone`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const css = readFileSync(new URL('../src/routes/game/game.css', import.meta.url), 'utf8');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="rgb(240,0,0)"/></svg>`;
    const src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    await page.setContent(`<style>html, body { margin: 0; width: 100%; height: 100%; } ${css}</style>
      <div class="game-loading-layer"><picture class="game-loading-art-fill"><img src="${src}" /></picture>
      <picture class="game-loading-art"><img src="${src}" /></picture></div>`);
    await page.locator('.game-loading-art img').evaluate((image: HTMLImageElement) => image.decode());
    const foreground = page.locator('.game-loading-art img');
    const fill = page.locator('.game-loading-art-fill');
    await expect(foreground).toHaveCSS('object-fit', 'contain');
    await expect(fill.locator('img')).toHaveCSS('object-fit', 'cover');
    await expect(fill).toHaveCSS('filter', /blur.*brightness/);
    const { data, info } = await sharp(await page.screenshot({ scale: 'css' }))
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const red = (x: number, y: number) => data[(y * info.width + x) * info.channels]!;
    expect(red(195, 422)).toBeGreaterThan(200);
    expect(red(195, 20)).toBeLessThan(150);
    expect(red(195, 20)).toBeGreaterThan(10);
  });
}

test('covers a phone edge to edge with no bars when the art has a separate logo', async ({ page }) => {
  // A Safari phone viewport (390x693) is wider than the 9:19.5 phone art; contain left bars on both sides (open-games #1608).
  await page.setViewportSize({ width: 390, height: 693 });
  const css = readFileSync(new URL('../src/routes/game/game.css', import.meta.url), 'utf8');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="780" height="1688"><rect width="100%" height="100%" fill="rgb(240,0,0)"/></svg>`;
  const src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  await page.setContent(`<style>html, body { margin: 0; width: 100%; height: 100%; } ${css}</style>
    <div class="game-loading-layer is-cover"><picture class="game-loading-art"><img src="${src}" /></picture></div>`);
  await page.locator('.game-loading-art img').evaluate((image: HTMLImageElement) => image.decode());
  await expect(page.locator('.game-loading-art img')).toHaveCSS('object-fit', 'cover');
  const { data, info } = await sharp(await page.screenshot({ scale: 'css' }))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const red = (x: number, y: number) => data[(y * info.width + x) * info.channels]!;
  for (const [x, y] of [
    [1, 346],
    [388, 346],
    [195, 1],
    [195, 691],
  ] as const)
    expect(red(x, y)).toBeGreaterThan(200);
});

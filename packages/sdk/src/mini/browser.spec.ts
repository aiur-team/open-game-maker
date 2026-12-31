import { expect, test, type Page } from '@playwright/test';

async function openFixture(page: Page) {
  await page.goto('/mini/host.html');
  // Read results from the host so Playwright's serializer still has access to browser globals.
  await page.waitForFunction(() => document.querySelector('iframe')?.contentWindow?.__miniFixture !== undefined);
}

test('runs a Mini entry with real sprites, rectangles and bitmap text', async ({ page }) => {
  await openFixture(page);
  const { clockWorks, pixels } = await page.evaluate(() => {
    const fixture = document.querySelector('iframe')!.contentWindow!.__miniFixture;
    return { clockWorks: fixture.clockWorks, pixels: fixture.pixels };
  });
  expect(clockWorks).toBe(true);
  expect(pixels).toEqual({
    sprite: [34, 136, 85, 255],
    croppedSprite: [34, 136, 85, 255],
    rect: [209, 75, 36, 255],
    bitmapGlyph: [19, 109, 249, 255],
    transparentGlyphPixel: [0, 0, 0, 0],
  });
});

test('guards the game realm before evaluating the module', async ({ page }) => {
  await openFixture(page);
  const refused = await page.evaluate(() => document.querySelector('iframe')!.contentWindow!.__miniFixture.refused);
  expect(refused.documentCreation).toContain('document.createElement');
  expect(refused.textNode).toContain('mini subset: Text is not available');
  expect(refused.option).toContain('mini subset: Option is not available');
  expect(refused.filterRead).toContain('CanvasRenderingContext2D.filter');
  expect(refused.filterWrite).toContain('CanvasRenderingContext2D.filter');
  expect(refused.css).toContain('CSS');
  expect(refused.wasm).toContain('WebAssembly');
  expect(refused.webgl).toMatch(/getContext.*webgl2/);
  expect(refused.localStorage).toContain('mini subset: localStorage is not available');
  expect(refused.beacon).toContain('mini subset: navigator.sendBeacon is not available');
  expect(refused.secondInstall).toContain('only one canvas');
  expect(refused.translate).toMatch(/translate.*integer/);
  expect(refused.scale).toMatch(/scale.*integer/);
  expect(refused.closedSprite).toBe('TypeError: mini subset: drawImage requires an open bitmap');
  expect(await page.evaluate(() => document.createElement('div').tagName)).toBe('DIV');
});

test('retains the document and clock properties required by the SDK bridge', async ({ page }) => {
  await openFixture(page);
  const bridge = await page.evaluate(() => document.querySelector('iframe')!.contentWindow!.__miniFixture.bridge);
  expect(bridge.referrer).toBe(page.url());
  expect(bridge.visibilityState).toBe('visible');
  expect(bridge.hidden).toBe(false);
  expect(bridge.timeOrigin).toBeGreaterThan(0);
});

test('rejects invalid, oversized and out-of-bundle images', async ({ page }) => {
  await openFixture(page);
  const refused = await page.evaluate(() => document.querySelector('iframe')!.contentWindow!.__miniFixture.refused);
  expect(refused.invalidPng).toMatch(/loadImage.*PNG/);
  expect(refused.oversizedPng).toMatch(/loadImage.*512/);
  expect(refused.parentPath).toMatch(/loadImage.*bundle-relative/);
  expect(refused.absolutePath).toMatch(/loadImage.*bundle-relative/);
  expect(refused.invalidBundle).toMatch(/bundle URL.*same-origin/);
});

test('500-sprite benchmark stays below 5% overhead in the middle one of five loads', async ({ page }, testInfo) => {
  test.slow();
  const loads = [];
  // Now and then one load runs slower on one side from start to end. Slow code is slow in every load.
  for (let load = 0; load < 5; load++) {
    await page.goto('/mini/host.html?benchmark');
    await page.waitForFunction(() => document.querySelector('iframe')?.contentWindow?.__miniBenchmark !== undefined);
    loads.push(await page.evaluate(() => document.querySelector('iframe')!.contentWindow!.__miniBenchmark()));
  }
  await testInfo.attach('500-sprite timing', { body: JSON.stringify(loads, null, 2), contentType: 'application/json' });
  const overheads = loads.map(({ overheadPercent }) => overheadPercent).sort((a, b) => a - b);
  console.log(`Mini 500-sprite overhead ${overheads.map((percent) => `${percent.toFixed(2)}%`).join(', ')}`);
  expect(overheads[2]).toBeLessThan(5);
});

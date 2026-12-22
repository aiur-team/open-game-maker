import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};
let server: Server;
let origin: string;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname);
    const file = [join(dist, path), join(dist, path, 'index.html')].find(
      (candidate) => candidate.startsWith(dist) && existsSync(candidate) && statSync(candidate).isFile(),
    );
    if (!file) return void response.writeHead(404).end();
    const data = readFileSync(file);
    const contentType = types[extname(file)] ?? 'application/octet-stream';
    const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : data.length - 1, data.length - 1);
      if (start > end) return void response.writeHead(416, { 'content-range': `bytes */${data.length}` }).end();
      response.writeHead(206, {
        'content-type': contentType,
        'content-range': `bytes ${start}-${end}/${data.length}`,
        'content-length': end - start + 1,
        'accept-ranges': 'bytes',
      });
      return void response.end(data.subarray(start, end + 1));
    }
    response.writeHead(200, { 'content-type': contentType, 'content-length': data.length, 'accept-ranges': 'bytes' });
    response.end(data);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

for (const [width, height] of [
  [390, 844],
  [844, 390],
  [820, 1180],
  [1440, 900],
] as const) {
  test(`every section and picture fits at ${width}x${height}`, async ({ page }) => {
    const failures: string[] = [];
    page.on('response', (response) => {
      if (response.url().startsWith(origin) && response.status() >= 400) failures.push(response.url());
    });
    await page.setViewportSize({ width, height });
    await page.goto(origin, { waitUntil: 'load' });
    await expect(page.locator('#top')).toHaveCSS('min-height', `${height}px`);
    const pageHeight = () => page.evaluate(() => document.documentElement.scrollHeight);
    const before = await pageHeight();
    for (const picture of await page.locator('.hv-shot img, .hv-options img').all()) {
      await picture.scrollIntoViewIfNeeded();
      await expect.poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      const box = (await picture.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      // Never stretched or cropped: the picture has its device's shape.
      const natural = await picture.evaluate(
        (img) => (img as HTMLImageElement).naturalWidth / (img as HTMLImageElement).naturalHeight,
      );
      expect(Math.abs(box.width / box.height / natural - 1)).toBeLessThan(0.02);
    }
    // Lazy pictures keep their place: the page never jumps as they load. Two pixels are left for rounding their heights.
    expect(Math.abs((await pageHeight()) - before)).toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(failures).toEqual([]);
  });
}

test('nothing moves when motion is reduced', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin, { waitUntil: 'load' });
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('the four phones play one film while they are in view', async ({ page }) => {
  const films: string[] = [];
  page.on('request', (request) => request.url().endsWith('.mp4') && films.push(request.url()));
  await page.goto(origin, { waitUntil: 'load' });
  expect(films).toEqual([]);
  await page.locator('#live').scrollIntoViewIfNeeded();
  const screens = page.locator('#live .hv-shot canvas');
  await expect(screens).toHaveCount(4);
  const picture = () => screens.first().evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const first = await picture();
  await expect.poll(picture).not.toBe(first);
  await page.locator('#top').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const stopped = await picture();
  await page.waitForTimeout(500);
  expect(await picture()).toBe(stopped);
});

test('the match keeps its stills when motion is reduced', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin, { waitUntil: 'load' });
  await page.locator('#live').scrollIntoViewIfNeeded();
  await page.waitForTimeout(1000);
  await expect(page.locator('#live canvas')).toHaveCount(0);
});

/** The colours behind the page, as painted now. */
const clouds = (page: Page) => page.locator('.hv-flow').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());

test('the colours drift slowly, and stand still when motion is reduced', async ({ page }) => {
  await page.goto(origin, { waitUntil: 'load' });
  const first = await clouds(page);
  await expect.poll(() => clouds(page)).not.toBe(first);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(500);
  const stopped = await clouds(page);
  await page.waitForTimeout(500);
  expect(await clouds(page)).toBe(stopped);
});

test('dark mode follows the device, and the visitor’s own choice wins and stays', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(origin, { waitUntil: 'load' });
  const theme = page.getByRole('button', { name: 'Dark mode' });
  await expect(theme).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.hv')).toHaveCSS('color', 'rgb(251, 246, 234)');
  await theme.click();
  await expect(page.locator('.hv')).toHaveCSS('color', 'rgb(29, 27, 22)');
  await page.reload({ waitUntil: 'load' });
  await expect(theme).toHaveAttribute('aria-pressed', 'false');
});

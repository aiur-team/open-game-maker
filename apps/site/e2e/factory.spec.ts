import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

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

test('built factory loads artwork, switches orientation, and loops the conveyor', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.url().startsWith(origin) && response.status() >= 400) errors.push(response.url());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('load');
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.images]
          .filter((image) => image.loading !== 'lazy')
          .every((image) => image.complete && image.naturalWidth > 0),
      ),
    )
    .toBe(true);
  await expect(page.locator('#cargo > *')).not.toHaveCount(0);
  await page.getByRole('button', { name: 'Vertical' }).click();
  await expect(page.locator('#set-v')).toBeVisible();
  await expect(page.locator('#set-h')).toBeHidden();
  expect(errors).toEqual([]);
  const offset = await page.locator('#cargo').evaluate((cargo) => {
    const animation = cargo.getAnimations().find((entry) => entry.animationName === 'carry');
    if (!animation) throw new Error('conveyor animation missing');
    const children = [...cargo.children];
    const first = children[0]!;
    const repeat = children[children.length / 2]!;
    animation.pause();
    animation.currentTime = 0;
    const start = repeat.getBoundingClientRect().left;
    animation.currentTime = 79_999;
    const end = first.getBoundingClientRect().left;
    return Math.abs(start - end);
  });
  expect(offset).toBeLessThan(1);
});

for (const { width, height, editorWidth, reviewDefault } of [
  { width: 390, height: 844, editorWidth: 156, reviewDefault: 'v' },
  { width: 1440, height: 900, editorWidth: 195, reviewDefault: 'h' },
]) {
  test(`the approved canvas sections and artwork render at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#splash')).toHaveCSS('height', `${height}px`);
    const lines = page.locator('#splash h1 span');
    await expect(lines).toHaveCount(2);
    const [first, second] = await lines.evaluateAll((elements) =>
      elements.map((line) => line.getBoundingClientRect().y),
    );
    expect(second).toBeGreaterThan(first!);
    await expect(page.locator('#s10 .ns-scr').first()).toHaveCSS('width', `${editorWidth}px`);
    const canvasTop = await page.locator('#s10').evaluate((section) => {
      section.scrollIntoView({ behavior: 'instant' });
      return section.getBoundingClientRect().top;
    });
    const navigationBottom = await page
      .locator('.factory-nav nav')
      .evaluate((nav) => nav.getBoundingClientRect().bottom);
    expect(navigationBottom).toBeLessThanOrEqual(canvasTop);

    for (const [section, count] of [
      ['#s10', 3],
      ['#s7', 5],
      ['#s8', 2],
      ['#s9', 3],
    ] as const) {
      const images = page.locator(`${section} img`);
      await expect(images).toHaveCount(count);
      for (const image of await images.all()) {
        await image.scrollIntoViewIfNeeded();
        await expect.poll(() => image.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });

  test(`continuous review shows both capture orientations at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${origin}/?still`, { waitUntil: 'domcontentloaded' });
    const review = page.locator('#review');
    await expect(review.locator('button[aria-pressed="true"]')).toHaveAttribute('data-set', reviewDefault);
    await expect(review.locator('.set:visible')).toHaveAttribute('id', `set-${reviewDefault}`);
    for (const { set, name, ratio } of [
      { set: 'h', name: 'Horizontal', ratio: 16 / 9 },
      { set: 'v', name: 'Vertical', ratio: 9 / 16 },
    ]) {
      const toggle = review.getByRole('button', { name });
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      const images = review.locator(`#set-${set}:visible .art img`);
      await expect(images).toHaveCount(3);
      const captures = await images.evaluateAll(async (elements: HTMLImageElement[]) => {
        const loaded = [];
        for (const image of elements) {
          image.scrollIntoView({ block: 'center', behavior: 'instant' });
          await image.decode();
          loaded.push({
            alt: image.alt,
            source: image.naturalWidth / image.naturalHeight,
            rendered: image.clientWidth / image.clientHeight,
          });
        }
        return loaded;
      });
      for (const capture of captures) {
        expect(capture.alt).toMatch(/\S/);
        expect(capture.source).toBeCloseTo(ratio, 2);
        expect(Math.abs(capture.rendered - ratio)).toBeLessThan(0.02);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test('unrelated campaign parameters do not activate preview controls', async ({ page }) => {
  await page.goto(`${origin}/?utm_source=advertising&campaign=stillness`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#set-h')).toBeVisible();
  await expect(page.locator('#set-v')).toBeHidden();
  await expect(page.locator('html')).not.toHaveClass(/still/);
});

test('two phone captures play', async ({ page }) => {
  await page.addInitScript(() => {
    const pending = new Set<number>();
    const request = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    (window as Window & { pendingFactoryFrames: Set<number> }).pendingFactoryFrames = pending;
    window.requestAnimationFrame = (callback) => {
      const id = request((time) => {
        pending.delete(id);
        callback(time);
      });
      pending.add(id);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      pending.delete(id);
      cancel(id);
    };
  });
  const failures: string[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/captures/blobs-versus-') && response.status() >= 400) failures.push(response.url());
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.locator('#duo').scrollIntoViewIfNeeded();
  await expect
    .poll(
      async () =>
        page.locator('#duo video').evaluateAll(
          (videos) =>
            videos.length === 2 &&
            videos.every((video) => {
              const v = video as HTMLVideoElement;
              return !v.paused && v.currentTime > 0 && v.readyState >= 2;
            }),
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  expect(failures).toEqual([]);
  const first = page.locator('#duo video').first();
  const resumedAt = await first.evaluate(async (element) => {
    const video = element as HTMLVideoElement;
    video.pause();
    await video.play();
    return video.currentTime;
  });
  await expect
    .poll(() => first.evaluate((video) => (video as HTMLVideoElement).currentTime))
    .toBeGreaterThan(resumedAt);
  const pendingFrames = await page.evaluate(() => {
    const video = document.querySelector('#duo video')!;
    for (let i = 0; i < 3; i++) video.dispatchEvent(new Event('play'));
    return (window as Window & { pendingFactoryFrames: Set<number> }).pendingFactoryFrames.size;
  });
  expect(pendingFrames).toBe(1);
  await expect
    .poll(() =>
      page.locator('#duo video').evaluateAll((videos) => {
        const first = videos[0] as HTMLVideoElement;
        return first.currentTime < first.duration - 3;
      }),
    )
    .toBe(true);
  await page.locator('#duo video').evaluateAll((videos) => {
    const [first, second] = videos as HTMLVideoElement[];
    second!.currentTime = first!.currentTime + 2;
  });
  await expect
    .poll(
      () =>
        page.locator('#duo video').evaluateAll((videos) => {
          const [first, second] = videos as HTMLVideoElement[];
          return Math.abs(first!.currentTime - second!.currentTime);
        }),
      { timeout: 2_000 },
    )
    .toBeLessThan(0.2);
  await first.evaluate((element) => {
    const video = element as HTMLVideoElement;
    video.currentTime = video.duration - 0.2;
  });
  await expect
    .poll(
      () =>
        first.evaluate((element) => {
          const video = element as HTMLVideoElement;
          return !video.paused && video.currentTime < 1;
        }),
      { timeout: 10_000 },
    )
    .toBe(true);

  await page.locator('#splash').evaluate((splash) => splash.scrollIntoView({ behavior: 'instant' }));
  const videos = page.locator('#duo video');
  const paused = () => videos.evaluateAll((elements) => elements.map((video) => (video as HTMLVideoElement).paused));
  await expect.poll(paused).toEqual([true, true]);
  // An ended event queued before leaving the stage must respect the observer's pause.
  await first.dispatchEvent('ended');
  expect(await paused()).toEqual([true, true]);
});

test('the blob crosses the pipe and lands with the trash', async ({ page }) => {
  await page.goto(`${origin}/?still`, { waitUntil: 'domcontentloaded' });
  const circle = page.locator('#goo circle').first();
  await expect(page.locator('#duo video[src]')).toHaveCount(0);
  await expect(circle).toHaveAttribute('cx', '500');
  await expect(circle).toHaveAttribute('r', '26');

  // The videos can keep network requests open while seeking; the rendered SVG is the readiness signal here.
  await page.goto(`${origin}/?still&t=0`, { waitUntil: 'domcontentloaded' });
  expect(Number(await circle.getAttribute('r'))).toBe(0);
  await page.goto(`${origin}/?still&t=3.2`, { waitUntil: 'domcontentloaded' });
  expect(Number(await circle.getAttribute('r'))).toBeGreaterThan(0);
  expect(Number(await circle.getAttribute('cy'))).toBeCloseTo(110, 0);
  await expect
    .poll(() =>
      page.locator('#duo video').evaluateAll((videos) =>
        videos.map((video) => {
          const v = video as HTMLVideoElement;
          return !v.seeking && v.readyState >= 2 ? Math.round(v.currentTime * 10) / 10 : -1;
        }),
      ),
    )
    .toEqual([3.2, 3.2]);
  await page.goto(`${origin}/?still&t=5.1`, { waitUntil: 'domcontentloaded' });
  expect(Number(await circle.getAttribute('r'))).toBeGreaterThan(0);
  await page.goto(`${origin}/?still&t=5.134`, { waitUntil: 'domcontentloaded' });
  expect(Number(await circle.getAttribute('r'))).toBe(0);
  expect(Number(await circle.getAttribute('cy'))).toBeCloseTo(290, 0);
});

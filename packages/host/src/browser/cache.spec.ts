import { expect, test, type Page } from '@playwright/test';

const gameOrigin = 'http://127.0.0.1:4174';
const blobPath = `/a/${'a'.repeat(64)}.glb`;
const buildCodePath = (buildId: string) => `/g/cache-game/${buildId}/game.js`;
const publishedUrl = `${gameOrigin}/api/v1/games/offline-game/published`;
const offlineBuildPath = (buildId: string) => `/g/offline-game/${buildId}/index.html?standalone=1`;

async function gameCacheMessage(
  page: Page,
  message: { type: 'gm:pin-game'; assets: readonly string[] } | { type: 'gm:unpin-game' },
): Promise<unknown> {
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  return page.evaluate(
    (data) =>
      new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const timeout = setTimeout(() => {
          channel.port1.close();
          reject(new Error('Service worker did not acknowledge game cache request'));
        }, 3_000);
        channel.port1.onmessage = (event) => {
          clearTimeout(timeout);
          channel.port1.close();
          resolve(event.data);
        };
        navigator.serviceWorker.controller!.postMessage(data, [channel.port2]);
      }),
    message,
  );
}

async function currentRelease(page: Page): Promise<unknown> {
  return page.evaluate(async (url) => (await fetch(url)).json(), publishedUrl);
}

test('fetches artifacts from the host on every load', async ({ page, request }) => {
  await request.delete(`${gameOrigin}/test/request-counts`);

  await page.goto(`${gameOrigin}/g/cache-game/b1/index.html`);
  await expect(page.locator('#cache-result')).toHaveText('fixture-asset');
  await page.goto(`${gameOrigin}/g/cache-game/b2/index.html`);
  await expect(page.locator('#cache-result')).toHaveText('fixture-asset');
  await page.reload();
  await expect(page.locator('#cache-result')).toHaveText('fixture-asset');

  const counts = (await (await request.get(`${gameOrigin}/test/request-counts`)).json()) as Record<string, number>;
  expect(counts[blobPath]).toBe(3);
  expect(counts[buildCodePath('b2')]).toBe(2);
  expect(await page.evaluate(() => caches.keys())).not.toEqual(expect.arrayContaining(['gm-blobs-v1']));
  expect(await page.evaluate(() => caches.keys())).not.toEqual(expect.arrayContaining(['gm-builds-v1']));
});

test('boots a pinned build in a new offline tab and checks releases when connected', async ({
  context,
  page,
  request,
}) => {
  expect((await request.put(`${publishedUrl}?build=b1`)).ok()).toBe(true);
  const entry = `${gameOrigin}${offlineBuildPath('b1')}`;
  await page.goto(entry);
  await expect(page.locator('#cache-result')).toHaveText('fixture-asset');
  await expect(gameCacheMessage(page, { type: 'gm:pin-game', assets: ['game.js', blobPath] })).resolves.toEqual({
    ok: true,
  });
  expect(await currentRelease(page)).toEqual({ buildId: 'b1', buildUrl: offlineBuildPath('b1') });

  await context.setOffline(true);
  const offline = await context.newPage();
  await offline.goto(entry);
  await expect(offline.locator('#cache-result')).toHaveText('fixture-asset');
  await offline.locator('#canvas').click();
  expect(await offline.evaluate(() => window.__taps)).toBe(1);

  expect((await request.put(`${publishedUrl}?build=b2`)).ok()).toBe(true);
  await context.setOffline(false);
  expect(await currentRelease(offline)).toEqual({ buildId: 'b2', buildUrl: offlineBuildPath('b2') });
  expect((await offline.reload())?.status()).toBe(404);
  await offline.goto(`${gameOrigin}${offlineBuildPath('b2')}`);
  await expect(offline.locator('#cache-result')).toHaveText('fixture-asset');
});

test('rejects a private file without leaving a partial offline pin', async ({ context, page, request }) => {
  expect((await request.put(`${publishedUrl}?build=b1`)).ok()).toBe(true);
  const entry = `${gameOrigin}${offlineBuildPath('b1')}`;
  await page.goto(entry);
  await expect(
    gameCacheMessage(page, { type: 'gm:pin-game', assets: ['game.js', blobPath, 'private.txt'] }),
  ).resolves.toEqual({ ok: false });

  await context.setOffline(true);
  const offline = await context.newPage();
  await expect(offline.goto(entry)).rejects.toThrow(/net::ERR_(?:FAILED|INTERNET_DISCONNECTED)/u);

  await context.setOffline(false);
  await expect(gameCacheMessage(page, { type: 'gm:pin-game', assets: ['game.js', blobPath] })).resolves.toEqual({
    ok: true,
  });
  await expect(gameCacheMessage(page, { type: 'gm:unpin-game' })).resolves.toEqual({ ok: true });
  await context.setOffline(true);
  await expect(offline.goto(entry)).rejects.toThrow(/net::ERR_(?:FAILED|INTERNET_DISCONNECTED)/u);
});

test('retries an incomplete pin without downloading its saved files again', async ({ page, request }) => {
  const countsUrl = `${gameOrigin}/test/request-counts`;
  await request.delete(countsUrl);
  expect((await request.put(`${publishedUrl}?build=b1`)).ok()).toBe(true);
  await page.goto(`${gameOrigin}${offlineBuildPath('b1')}`);
  await expect(page.locator('#cache-result')).toHaveText('fixture-asset');
  const pin = { type: 'gm:pin-game', assets: ['game.js', blobPath, 'retry.txt'] } as const;
  await expect(gameCacheMessage(page, pin)).resolves.toEqual({ ok: false });
  await expect(gameCacheMessage(page, pin)).resolves.toEqual({ ok: true });

  const counts = (await (await request.get(countsUrl)).json()) as Record<string, number>;
  expect(counts['/g/offline-game/b1/game.js']).toBe(2);
});

import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('offline-game.ts', import.meta.url))],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
});

test('restores an offline fixture game after suspend and reload', async ({ baseURL, context, page }) => {
  const host = new URL('/offline-saves/', baseURL);
  const game = new URL('game', host);
  const script = new URL('fixture.js', host);
  const unexpectedRequests: string[] = [];
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (url === host.href || url === game.href) {
      await route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><link rel="icon" href="data:,"><body><script src="fixture.js"></script>',
      });
    } else if (url === script.href) {
      await route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0]!.text });
    } else {
      unexpectedRequests.push(url);
      await route.abort();
    }
  });

  await page.goto(host.href);
  expect(await page.evaluate(async () => (await window.offlineSaveFixture).snapshot())).toMatchObject({
    data: { counter: 0 },
  });
  expect(await page.evaluate(async () => (await window.offlineSaveFixture).incrementAndSuspend())).toMatchObject({
    state: 'saved_local',
  });
  const saved = await page.evaluate(async () => (await window.offlineSaveFixture).snapshot());
  expect(saved).toMatchObject({ saveSchemaVersion: 1, data: { counter: 1 } });

  await page.reload();
  expect(await page.evaluate(async () => (await window.offlineSaveFixture).snapshot())).toEqual(saved);
  expect(unexpectedRequests).toEqual([]);
});

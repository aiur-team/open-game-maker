import { fileURLToPath } from 'node:url';

import type { ActionFrame } from '@ogm/contracts/input';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

test.use({ viewport: { width: 320, height: 240 }, deviceScaleFactor: 2 });

let bundle: string;
test.beforeAll(async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./fixture/main.ts', import.meta.url))],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
  });
  bundle = result.outputFiles[0]!.text;
});

function send(page: Page, actions: ActionFrame['actions'] = {}, act = true) {
  return page.evaluate(
    ({ actions, act }) => document.querySelector('iframe')!.contentWindow!.__miniMenuFixture.send(actions, act),
    { actions, act },
  );
}

function pixels(page: Page) {
  return page.evaluate(() => document.querySelector('iframe')!.contentWindow!.__miniMenuFixture.readPixels());
}

test('renders and navigates title, options and confirmation in the Mini realm', async ({ page }, testInfo) => {
  await page.route('**/mini/menu-fixture.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: bundle }),
  );
  await page.route('**/mini/font.png', (route) =>
    route.fulfill({ contentType: 'image/png', path: fileURLToPath(new URL('./fixture/font.png', import.meta.url)) }),
  );
  await page.route('**/mini/menu-fixture.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html>
        <body style="margin:0">
          <canvas width="320" height="240" style="display:block;image-rendering:pixelated"></canvas>
          <script type="module" src="./menu-fixture.js"></script>
        </body>`,
    }),
  );
  await page.goto('/health');
  await page.setContent(`<!doctype html>
    <body style="margin:0">
      <iframe title="Mini menu" src="/mini/menu-fixture.html"
        style="display:block;border:0;width:320px;height:240px"></iframe>
    </body>`);
  // Read the Mini fixture from the parent, where Playwright still has the browser DOM.
  await page.waitForFunction(() => document.querySelector('iframe')?.contentWindow?.__miniMenuFixture !== undefined);

  const down = { navigate: { x: 0, y: 1 } };
  const accept = { accept: true };
  const back = { cancel: true };
  expect(await send(page)).toMatchObject({ screen: 'MINI MENU', focused: 'PLAY' });
  const primary = await pixels(page);
  expect(primary.colors).toBeGreaterThanOrEqual(4);
  expect(await send(page, down)).toMatchObject({ focused: 'OPTIONS' });
  expect((await pixels(page)).checksum).not.toBe(primary.checksum);

  expect(await send(page, accept, false)).toMatchObject({ screen: 'MINI MENU' });
  expect(await send(page, accept)).toMatchObject({ screen: 'MINI MENU' });
  await send(page);
  expect(await send(page, accept)).toMatchObject({ screen: 'OPTIONS', focused: 'SOUND' });
  expect((await pixels(page)).checksum).not.toBe(primary.checksum);
  expect(await send(page, down)).toMatchObject({ focused: 'RESET' });
  const options = await pixels(page);
  expect(await send(page, accept)).toMatchObject({ screen: 'RESET SAVE?', focused: 'CANCEL' });
  const confirmation = await pixels(page);
  expect(confirmation.checksum).not.toBe(options.checksum);
  expect(await send(page, accept)).toMatchObject({ screen: 'RESET SAVE?', focused: 'CANCEL' });
  expect(await send(page, back)).toMatchObject({ screen: 'OPTIONS', focused: 'RESET' });
  expect((await pixels(page)).checksum).toBe(options.checksum);
  expect(await send(page, accept)).toMatchObject({ screen: 'RESET SAVE?' });
  expect((await pixels(page)).checksum).toBe(confirmation.checksum);
  expect(await send(page, down)).toMatchObject({ screen: 'RESET SAVE?', focused: 'RESET' });

  const path = testInfo.outputPath('mini-confirmation.png');
  const screenshot = await page.screenshot({ path, scale: 'device' });
  expect([screenshot.readUInt32BE(16), screenshot.readUInt32BE(20)]).toEqual([640, 480]);
  await testInfo.attach('Mini confirmation menu at 2×', { path, contentType: 'image/png' });

  expect(await send(page, accept)).toEqual({ screen: 'OPTIONS', focused: 'RESET', resets: 1 });
  expect(await send(page, back)).toMatchObject({ screen: 'MINI MENU', focused: 'OPTIONS' });
});

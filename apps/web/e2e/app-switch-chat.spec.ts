import { fileURLToPath } from 'node:url';

import { expect, test, type Locator } from '@playwright/test';
import { build } from 'esbuild';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState, setHidden } from './support/visibility';
import { artifactShot } from './support/artifact-shot';

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
test.describe.configure({ timeout: 180_000 });

let bundle: Buffer;

test.beforeAll(async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/solo-sdk-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"' },
    write: false,
  });
  bundle = Buffer.from(result.outputFiles[0]!.contents);
});

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'desktop', 'the chat is full screen only on a phone');
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'x-ogm-asset-content-type': 'text/html', 'x-ogm-transformed-integrity': 'identity' },
      body: '<html><body><script type="module" src="./solo-sdk-game.js"></script></body></html>',
    }),
  );
  await page.route('**/api/v1/artifacts/bytes/game/**/solo-sdk-game.js', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'x-ogm-asset-content-type': 'text/javascript', 'x-ogm-transformed-integrity': 'identity' },
      body: bundle,
    }),
  );
});

test('the change chat keeps its top bar tappable after switching apps and after a page restore', async ({
  page,
}, testInfo) => {
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Ask for a change' }).first().click();
  const back = page.locator('.build-chat-back');
  const title = page.locator('.build-chat-chat-head h3');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(back).toBeVisible();

  const switches: [string, () => Promise<void>][] = [
    [
      'app switch',
      async () => {
        await setHidden(page, true);
        await setHidden(page, false);
      },
    ],
    [
      'page restore',
      async () => {
        await setHidden(page, true);
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        await setHidden(page, false);
      },
    ],
  ];
  for (const [name, leaveAndReturn] of switches) {
    await leaveAndReturn();
    await page.waitForTimeout(1_000);
    await artifactShot(page, { path: testInfo.outputPath(`${name}.png`) });
    expect(await topmostAt(back), `${name}: Back`).toBe('itself');
    await expect(title, `${name}: title`).toBeVisible();
    await expect(title, `${name}: title passes taps through`).toHaveCSS('pointer-events', 'none');
    expect(await topmostAt(title, true), `${name}: title layer`).toBe('itself');
    expect(await topmostAt(menu), `${name}: Menu`).toBe('itself');
  }

  await menu.click();
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
});

/** Check a control's hit target, or temporarily make non-interactive text hittable to check its layer. */
async function topmostAt(control: Locator, checkLayer = false): Promise<string> {
  return control.evaluate((element, checkLayer) => {
    const style = (element as HTMLElement).style;
    const previous = style.pointerEvents;
    if (checkLayer) style.pointerEvents = 'auto';
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (checkLayer) style.pointerEvents = previous;
    return hit && element.contains(hit) ? 'itself' : (hit?.outerHTML.slice(0, 200) ?? 'nothing');
  }, checkLayer);
}

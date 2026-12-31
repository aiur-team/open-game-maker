import { expect, test, type Locator } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { buildId, installFrameAssetApi, installGameApi } from './support/mock-game-api';
import { bridgeOrigin } from './support/visibility';

/* #3828: the message bar lay over the closed asset library's category buttons. */

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const groups = ['Ground', 'Fences', 'Walls', 'Doors', 'Roofs', 'Nature', 'Props', 'Characters', 'Effects'];
const library = {
  groups: groups.map((label) => ({ id: label.toLowerCase(), label })),
  packs: [{ id: 'rural', label: 'Rural' }],
  items: groups.map((label) => ({ id: label, label, group: label.toLowerCase(), pack: 'rural', tags: [] })),
};

/** Whether a press on the button's middle reaches it. */
const reachable = (button: Locator) =>
  button.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [390, 844],
] as const)
  test(`the message bar stands clear of the asset library at ${width}x${height}`, async ({ page, isMobile }, info) => {
    test.skip(isMobile !== width < 700, 'one project for each size');
    await page.setViewportSize({ width, height });
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await installFrameAssetApi(page);
    await page.route('**/api/v1/games/game/editor/library', (route) => route.fulfill({ json: library }));
    /* The editor of panels, whose message bar stays while the chat is closed. A game with a palette has no library. */
    const fixture = async (path: string) =>
      (await (await page.request.get(`${bridgeOrigin}/g/game/${buildId}/${path}`)).json()) as object;
    const manifest = {
      ...(await fixture('manifest.json')),
      palette: { categories: [], items: [] },
      editorPanels: [{ id: 'tuning', controls: [] }],
    };
    const doc = await fixture('design/design.json');
    await page.route(`**/api/v1/games/game/builds/${buildId}/design`, (route) =>
      route.fulfill({ json: { rev: 4, buildId, doc } }),
    );
    await page.route(`**/api/v1/artifacts/bytes/game/${buildId}/manifest.json`, (route) =>
      route.fulfill({
        contentType: 'application/octet-stream',
        headers: { 'x-ogm-asset-content-type': 'application/json', 'x-ogm-transformed-integrity': 'identity' },
        body: JSON.stringify(manifest),
      }),
    );
    await page.goto('/g/game?mode=edit&test');

    const sheet = page.getByRole('region', { name: 'Library' });
    const bar = page.locator('.library-composer aiur-composer');
    await expect(sheet.getByRole('button', { name: 'Ground' })).toBeVisible();
    await expect(bar).toBeVisible();
    await expect
      .poll(async () => {
        const [a, b] = [(await bar.boundingBox())!, (await sheet.boundingBox())!];
        return Math.round(a.y + a.height - b.y);
      }, 'pixels of the bar over the library')
      .toBeLessThanOrEqual(0);
    await info.attach(`library-${width}x${height}`, { body: await page.screenshot(), contentType: 'image/png' });
    for (const name of groups) {
      const chip = sheet.getByRole('button', { name, exact: true });
      await chip.scrollIntoViewIfNeeded();
      await expect.poll(() => reachable(chip), name).toBe(true);
    }
    /* The open library still has the bar out of its way, and closing it brings the bar back above. */
    await sheet.getByRole('button', { name: 'Effects', exact: true }).click();
    await expect(bar).toBeHidden();
    await sheet.getByRole('button', { name: 'Library', exact: true }).click();
    await expect(bar).toBeVisible();
    expect(await reachable(sheet.getByRole('button', { name: 'Effects', exact: true }))).toBe(true);
  });

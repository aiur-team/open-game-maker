import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

for (const size of [
  { width: 844, height: 390 },
  { width: 390, height: 844 },
])
  test(`nothing of the editor covers Replay at ${size.width}x${size.height}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    await installGameApi(page);
    await installAuthRoutes(page, { signedIn: true });
    await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
    const replay = page.getByRole('button', { name: 'Replay', exact: true });
    await expect(replay).toBeVisible();
    await info.attach('replay', { body: await page.screenshot(), contentType: 'image/png' });
    const { x, y, width, height } = (await replay.boundingBox())!;
    const covering = () =>
      page
        .locator('.ogm-board.ev .ctop > *, #edit-chat aiur-composer, .studio-menu-button')
        .filter({ visible: true })
        .evaluateAll(
          (parts, box) =>
            parts.flatMap((part) => {
              const other = part.getBoundingClientRect();
              const apart =
                other.right <= box.x ||
                box.x + box.width <= other.left ||
                other.bottom <= box.y ||
                box.y + box.height <= other.top;
              return apart ? [] : [part.className || part.tagName];
            }),
          { x, y, width, height },
        );
    await expect.poll(covering).toEqual([]);
  });

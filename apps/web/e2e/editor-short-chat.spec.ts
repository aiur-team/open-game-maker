import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

test('on a short screen the open chat’s button does not cover Replay', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await installGameApi(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
  const bubble = page.locator('.edit-workspace-chat-bubble');
  await bubble.click();
  await expect(bubble).toHaveAttribute('aria-expanded', 'true');

  const replay = page.getByRole('button', { name: 'Replay', exact: true });
  await expect
    .poll(async () => {
      const [a, b] = [await replay.boundingBox(), await bubble.boundingBox()];
      if (!a || !b) return 'missing';
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      return apart ? 'apart' : 'overlapping';
    })
    .toBe('apart');
});

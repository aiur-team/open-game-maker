import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installVersioningRoutes } from './fixtures/versioning-routes';

test.use({ serviceWorkers: 'block' });

test('the logo on the Releases page takes the click', async ({ page }) => {
  await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/releases?v=main');
  await expect(page.getByRole('button', { name: 'Publish' })).toBeVisible();

  const logo = page.getByRole('link', { name: 'Open Game Maker' });
  await expect(logo).toBeVisible();
  const box = (await logo.boundingBox())!;
  const hit = await page.evaluate(
    ({ x, y }) => {
      const top = document.elementFromPoint(x, y);
      return { onLogo: Boolean(top?.closest('.studio-logo')), what: top?.outerHTML.slice(0, 160) };
    },
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  expect(hit, hit.what).toMatchObject({ onLogo: true });
  await logo.click();
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
});

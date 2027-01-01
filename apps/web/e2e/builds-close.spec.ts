import { expect, test, type Locator } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, job, json, openBuildChat } from './support/build-chat-fixtures';

test.use({ serviceWorkers: 'block' });

/** Whether a press in the middle of it lands on it, not on something drawn over it. */
const pressable = (button: Locator) =>
  button.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });

for (const [name, width, height] of [
  ['phone', 390, 844],
  ['desktop', 1440, 900],
] as const) {
  test(`the Builds list's title, its Close and the app's Menu are all in the open at ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await installAuthRoutes(page, { signedIn: true });
    await installBuildRoutes(page);
    await page.route('**/api/v1/jobs?gameId=*', (route) => json(route, { jobs: [job] }));
    await page.goto('/all?test');
    await openBuildChat(page);
    const dock = page.locator('.build-chat-dock');
    await dock.getByRole('button', { name: /back/i }).first().click();
    const close = dock.getByRole('button', { name: 'Close', exact: true });
    await expect(close).toBeVisible();
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    const [c, m] = [(await close.boundingBox())!, (await menu.boundingBox())!];
    /* Neither covers any part of the other. */
    expect(c.x + c.width <= m.x || c.y + c.height <= m.y || m.y + m.height <= c.y).toBe(true);
    expect(await pressable(close)).toBe(true);
    expect(await pressable(dock.getByRole('heading', { name: 'Builds' }))).toBe(true);
    expect(await pressable(menu)).toBe(true);
    await close.click();
    await expect(close).toBeHidden();
  });
}

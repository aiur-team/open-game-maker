import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState } from './support/visibility';

test.use({ serviceWorkers: 'block' });

async function pause(page: Page, name: string) {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page, undefined, name);
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await page.getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Paused' });
  await expect(menu.getByRole('heading', { name })).toBeVisible();
  return menu;
}

test('the pause menu shows the whole name of a game', async ({ page }) => {
  const title = (await pause(page, 'The House of Loki')).getByRole('heading');
  const cut = await title.evaluate((element) => ({
    right: element.scrollWidth - element.clientWidth,
    below: element.scrollHeight - element.clientHeight,
  }));
  expect(cut).toEqual({ right: 0, below: 0 });
});

test('the longest name leaves room for the buttons, with the largest text on a phone on its side', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(() => localStorage.setItem('ogm.settings', JSON.stringify({ textScale: 2 })));
  const menu = await pause(page, 'Restorebound '.repeat(9).trim());
  for (const name of ['Resume', 'Leave game'])
    await expect(menu.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
});

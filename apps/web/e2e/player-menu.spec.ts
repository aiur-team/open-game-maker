import { expect, test, type Locator } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });

/* No game is open on the games list, so a player's menu leads to Settings and out instead (#3775). */
test('a player gets from the games list to Settings with the keyboard, and signs out there', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability: 'player' } }),
  );
  let signedOut = 0;
  await page.route('**/auth/sign-out', (route) => {
    signedOut += 1;
    return route.fulfill({ json: { success: true } });
  });
  await page.goto('/all?test');
  const orb = page.getByRole('button', { name: 'Menu' });
  await orb.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('dialog', { name: 'Menu' });
  const closeButton = menu.getByRole('button', { name: 'Close menu' });
  await expect(closeButton).toBeFocused();
  await expect(menu.getByRole('button')).toHaveText(['', 'Report a bug', 'Sign out']);
  const [sheet, close] = [(await menu.boundingBox())!, (await closeButton.boundingBox())!];
  expect(sheet.x + sheet.width - (close.x + close.width)).toBeLessThan(20);

  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(orb).toBeFocused();

  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(menu.getByRole('link', { name: 'Settings' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/settings/);
  await expect(menu).toBeHidden();

  await orb.click();
  await menu.getByRole('button', { name: 'More' }).click();
  await menu.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => signedOut).toBe(1);
});

/** The frame of a menu, and every button and link that shows in it: its size, its icon and its colours. */
const look = (menu: Locator) =>
  menu.evaluate(async (dialog) => {
    await Promise.all(dialog.getAnimations({ subtree: true }).map(({ finished }) => finished));
    const frame = dialog.querySelector('.mf-panel') ?? dialog;
    const drawn = (element: Element) => {
      const { width, height } = element.getBoundingClientRect();
      const { color, background, border, borderRadius, boxShadow, font, padding } = getComputedStyle(element);
      return { width, height, color, background, border, borderRadius, boxShadow, font, padding };
    };
    const controls = [...frame.querySelectorAll('button, a')].filter((control) => control.getClientRects().length > 0);
    return {
      frame: { ...drawn(frame), x: frame.getBoundingClientRect().x, height: 'as its rows need' },
      controls: Object.fromEntries(
        controls.map((control) => [
          control.getAttribute('aria-label') ?? control.textContent!.trim(),
          { ...drawn(control), icon: control.querySelector('svg')?.outerHTML },
        ]),
      ),
    };
  });

/* Kevin, 2026-12-22, on a player's menu: "why does this menu differ from standard menu button menu? it shouldnt". */
for (const path of ['/all', '/settings'])
  test(`a player's menu on ${path} is a maker's with fewer rows`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await installAuthRoutes(page, { signedIn: true });
    await mockGamesRoutes(page);
    let capability = 'creator';
    await page.route('**/api/v1/me', (route) =>
      route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability } }),
    );
    const menu = page.getByRole('dialog', { name: 'Menu' });
    const pages = async () => {
      await page.goto(`${path}?test`);
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await expect(menu.getByRole('button', { name: /^Tasks/ })).toHaveCount(capability === 'creator' ? 1 : 0);
      const looks = [await look(menu)];
      const more = menu.getByRole('button', { name: 'More' });
      if (await more.isVisible()) {
        await more.click();
        looks.push(await look(menu));
      }
      return looks;
    };
    const maker = await pages();
    capability = 'player';
    const player = await pages();
    expect(player.map(({ controls }) => Object.keys(controls))).toEqual(
      path === '/all'
        ? [['Close menu', 'Report a bug', 'Settings', 'Sign out']]
        : [
            ['Close menu', 'Games', 'Sound', 'Report a bug', 'More'],
            ['Back', 'Settings', 'Sign out'],
          ],
    );
    expect(maker).toMatchObject(player);
  });

/* Kevin, 2026-12-22, on the pause menu: "this is the menu i expect on esc or menu button click". */
test('Escape and the Menu button open the pause menu of a game that is still loading', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/artifacts/bytes/**', () => {});
  await page.goto('/g/game?test');
  const orb = page.getByRole('button', { name: 'Menu' });
  await expect(orb).toBeVisible();
  const menu = page.getByRole('dialog', { name: 'Game menu' });
  await page.keyboard.press('Escape');
  await expect(menu.getByRole('button', { name: 'Resume' })).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  /* #3406: the pill shows its triangle and its word, and with no room for both the triangle stays. */
  const resume = menu.getByRole('button', { name: 'Resume' });
  const triangle = () => resume.locator('svg').evaluate((icon) => icon.getBoundingClientRect().width);
  await expect(resume.locator('span')).toBeVisible();
  await expect.poll(triangle).toBe(28);
  await page.evaluate(() => document.documentElement.style.setProperty('--ogm-text-scale', '2'));
  await expect.poll(triangle).toBe(28);
  await expect(resume.locator('span')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await orb.click();
  await menu.getByRole('button', { name: 'Leave game' }).click();
  await expect(page).toHaveURL(/\/all/);
});

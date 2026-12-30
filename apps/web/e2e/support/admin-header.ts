import { expect, type Page } from '@playwright/test';

/** The page header's title is in the middle, on one line with Back and Menu. */
export async function expectAlignedHeader(page: Page, title: string) {
  const heading = page.getByRole('heading', { level: 1, name: title, exact: true });
  const back = page.getByRole('button', { name: 'Back', exact: true });
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(heading).toBeVisible();
  /* While the account loads, another header with the same title stands here; the page's own then takes its place. */
  await expect(page.getByText('Loading admin…')).toHaveCount(0);
  await expect(heading).toBeVisible();
  await expect(back).toBeVisible();
  await expect(menu).toBeVisible();
  await expect(menu).toHaveCSS('width', '44px');
  await expect(page.locator('.studio-logo')).toBeHidden();
  const [headingBox, backBox, menuBox, viewportWidth] = await Promise.all([
    heading.boundingBox(),
    back.boundingBox(),
    menu.boundingBox(),
    page.evaluate(() => document.documentElement.clientWidth),
  ]);
  if (!headingBox || !backBox || !menuBox) throw new Error('Header controls must be laid out');
  const menuY = menuBox.y + menuBox.height / 2;
  /* The Settings board's `.top` lines up the tops of its 40 px Back and 44 px Menu; the Admin boards centre them. */
  if (title === 'Settings') expect(backBox.y).toBe(menuBox.y);
  else expect(Math.abs(backBox.y + backBox.height / 2 - menuY)).toBeLessThanOrEqual(1);
  expect(Math.abs(headingBox.y + headingBox.height / 2 - menuY)).toBeLessThanOrEqual(1);
  expect(Math.abs(headingBox.x + headingBox.width / 2 - viewportWidth / 2)).toBeLessThanOrEqual(1);
}

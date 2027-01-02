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
  const measure = () =>
    Promise.all([
      heading.boundingBox(),
      back.boundingBox(),
      menu.boundingBox(),
      page.evaluate(() => document.documentElement.clientWidth),
    ]);
  // The header can render once more as the account arrives, so a box read between two renders is missing.
  let boxes = await measure();
  await expect.poll(async () => (boxes = await measure()).slice(0, 3).every(Boolean)).toBe(true);
  const [headingBox, backBox, menuBox, viewportWidth] = boxes;
  if (!headingBox || !backBox || !menuBox) throw new Error('Header controls must be laid out');
  const menuY = menuBox.y + menuBox.height / 2;
  if (title === 'Settings' && viewportWidth < 700) {
    /* The Settings board's `.top` on a phone: Back 16 px and Menu 14 px in, both 14 px down, the title beside them. */
    expect([backBox.x, backBox.y, backBox.width]).toEqual([16, 14, 40]);
    expect([viewportWidth - menuBox.x - menuBox.width, menuBox.y, menuBox.width]).toEqual([14, 14, 44]);
    expect([headingBox.y, headingBox.height]).toEqual([14, 44]);
  } else {
    /* Settings keeps the board's Back there too: 40 px beside the menu's 44, both 14 px down. */
    expect(Math.abs(backBox.y + backBox.height / 2 - menuY)).toBeLessThanOrEqual(title === 'Settings' ? 2 : 1);
  }
  expect(Math.abs(headingBox.y + headingBox.height / 2 - menuY)).toBeLessThanOrEqual(1);
  expect(Math.abs(headingBox.x + headingBox.width / 2 - viewportWidth / 2)).toBeLessThanOrEqual(1);
}

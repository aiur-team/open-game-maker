import { expect, test, type Page } from '@playwright/test';

import { card, openArena } from './support/editor-arena';

/* Issue 4939: the line at the top of the editor's panel, and the head beside it, set its height. */

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
test.describe.configure({ timeout: 180_000 });

type Point = { x: number; y: number };

const panel = (page: Page) => page.getByRole('region', { name: 'Catalogue' });
const heightOf = async (page: Page) => (await panel(page).boundingBox())!.height;
const line = async (page: Page, selector = '.ev .drawer > .grab') => {
  const box = (await page.locator(selector).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** The open tools have their place over the panel; folded they leave it room. */
const openPanel = async (page: Page) => {
  await openArena(page);
  await page.getByRole('button', { name: 'Collapse the tools' }).click();
};

const mouse = async (page: Page, { x, y }: Point, by: number) => {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + by, { steps: 6 });
  /* Slower than a swipe. */
  await page.waitForTimeout(300);
  await page.mouse.up();
};
const finger = async (page: Page, { x, y }: Point, by: number) => {
  const session = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: number) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: at === undefined ? [] : [{ x, y: at }] });
  await send('touchStart', y);
  for (let step = 1; step <= 6; step++) await send('touchMove', y + (by * step) / 6);
  await page.waitForTimeout(300);
  await send('touchEnd');
  await session.detach();
};

for (const [name, drag] of [
  ['the mouse', mouse],
  ['a finger', finger],
] as const)
  test(`the line makes the panel taller, shorter and folds it, with ${name}`, async ({ page }) => {
    await openPanel(page);
    const start = await heightOf(page);

    await drag(page, await line(page), -60);
    await expect.poll(() => heightOf(page)).toBeCloseTo(start + 60, 0);
    await drag(page, await line(page), 100);
    await expect.poll(() => heightOf(page)).toBeCloseTo(start - 40, 0);

    /* Another page of the panel has the same height. */
    await panel(page).locator('.chiprow > .round').click();
    await expect.poll(() => heightOf(page)).toBeCloseTo(start - 40, 0);
    await panel(page).locator('.chiprow > .round').click();

    /* It ends under the bar and the tools, and comes back down from there at once. */
    await drag(page, await line(page), -600);
    const tallest = await heightOf(page);
    const orb = (await page.getByRole('button', { name: /show the tools$/ }).boundingBox())!;
    expect((await panel(page).boundingBox())!.y).toBeGreaterThanOrEqual(orb.y + orb.height);
    await drag(page, await line(page), 50);
    await expect.poll(() => heightOf(page)).toBeCloseTo(tallest - 50, 0);

    await drag(page, await line(page), 700);
    await page.getByRole('button', { name: 'Expand the panel' }).click();
    await expect.poll(() => heightOf(page)).toBeCloseTo(start, 0);
  });

test('the head moves the panel too, without a press on the button the drag began on', async ({ page }) => {
  await openPanel(page);
  const start = await heightOf(page);
  const { x, y, width, height } = (await page.getByRole('button', { name: 'Collapse the panel' }).boundingBox())!;
  await mouse(page, { x: x + width / 2, y: y + height / 2 }, -40);
  await expect.poll(() => heightOf(page)).toBeCloseTo(start + 40, 0);
  await page.getByRole('button', { name: 'Collapse the panel' }).click();
  await expect(page.getByRole('button', { name: 'Expand the panel' })).toBeVisible();
});

test('the list still scrolls with a finger, and never moves the panel', async ({ page }) => {
  await openArena(page);
  await finger(page, await line(page), 100);
  const list = panel(page).locator('.scr').first();
  const box = (await list.boundingBox())!;
  const before = await heightOf(page);
  await finger(page, { x: box.x + box.width / 2, y: box.y + box.height - 10 }, -80);
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(20);
  expect(await heightOf(page)).toBeCloseTo(before, 0);
  await finger(page, { x: box.x + box.width / 2, y: box.y + 10 }, 90);
  expect(await heightOf(page)).toBeCloseTo(before, 0);
});

test('the sheet with the rest of the catalogue has the same line', async ({ page }) => {
  await openArena(page);
  await card(page, 'More from the catalogue').click();
  const sheet = page.getByRole('region', { name: 'Add assets' });
  const grab = '.editor-asset-browser-grab';
  const start = (await sheet.boundingBox())!.height;
  await finger(page, await line(page, grab), -90);
  await expect.poll(async () => (await sheet.boundingBox())!.height).toBeCloseTo(start + 90, 0);
  await finger(page, await line(page, grab), 640);
  await expect(sheet).toHaveCount(0);
  await expect(card(page, 'More from the catalogue')).toBeFocused();
});

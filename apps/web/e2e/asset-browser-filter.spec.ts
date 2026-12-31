import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

import { catalogue, installCatalogue } from './support/catalogue-page';

test.use({ serviceWorkers: 'block' });

async function attachState(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, animations: 'disabled' });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

const cards = (page: Page) => page.locator('.asset-browser-asset');
const ownerBar = (page: Page) => page.locator('.executor-chat-bar');
const imagesLoaded = (page: Page, selector: string) =>
  expect
    .poll(() =>
      page
        .locator(selector)
        .evaluateAll(
          (images) => images.length > 0 && images.every((img) => (img as HTMLImageElement).naturalWidth > 0),
        ),
    )
    .toBe(true);

test('phone: the filter sheet shows pack pictures and narrows the results only when applied', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installCatalogue(page);
  await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
  await expect(cards(page)).toHaveCount(5);
  await imagesLoaded(page, '.asset-browser-asset img');
  const trigger = page.getByRole('button', { name: 'Filter', exact: true });
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'Filter' });
  const pack = sheet.getByRole('checkbox', { name: '2D Character Pack 2', exact: true });
  await expect(sheet.locator('.asset-browser-pack-thumb img')).toHaveCount(5);
  await expect(sheet.locator('.asset-browser-pack-thumb[data-stack]')).toHaveCount(1);
  await imagesLoaded(page, '.asset-browser-filter-sheet img');
  await expect(sheet.getByRole('button', { name: 'Close filters' })).toBeFocused();
  await expect
    .poll(async () => Math.round((await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height))
    .toBe(844);
  await attachState(page, testInfo, 'sheet-open');

  await pack.check();
  await expect(sheet.locator('.asset-browser-pack-thumb[data-stack]')).toHaveCount(0);
  await expect(cards(page)).toHaveCount(5);
  await attachState(page, testInfo, 'sheet-selected');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(cards(page)).toHaveCount(5);

  await trigger.click();
  await expect(pack).not.toBeChecked();
  await pack.check();
  await sheet.getByRole('button', { name: 'Apply filters' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(cards(page)).toHaveCount(2);
  await expect(page.getByText('2 assets', { exact: true })).toBeVisible();
  await attachState(page, testInfo, 'filtered');

  await page.getByRole('button', { name: 'Filter, 1 selected' }).click();
  await expect(pack).toBeChecked();
  await expect(sheet.getByRole('checkbox')).toHaveCount(4);
  await attachState(page, testInfo, 'reopened');
  await sheet.getByRole('button', { name: 'Reset' }).click();
  await sheet.getByRole('button', { name: 'Apply filters' }).click();
  await expect(cards(page)).toHaveCount(5);
});

test('wide: the rail lists the packs with pictures and narrows the results at once', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installCatalogue(page);
  await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
  await expect(cards(page)).toHaveCount(5);
  const rail = page.getByRole('complementary', { name: 'Asset filters' });
  await expect(page.getByRole('button', { name: /^Filter/ })).toHaveCount(0);
  await expect(rail.locator('.asset-browser-pack-thumb img')).toHaveCount(5);
  await imagesLoaded(page, '.glass-asset-browser img');
  await attachState(page, testInfo, 'rail');
  await rail.getByRole('checkbox', { name: 'SSI 2D Character Pack 2' }).check();
  await expect(cards(page)).toHaveCount(2);
  await expect(page.getByText('2 assets', { exact: true })).toBeVisible();
  await attachState(page, testInfo, 'rail-filtered');
  await rail.getByRole('button', { name: 'Reset pack filter' }).click();
  await expect(cards(page)).toHaveCount(5);
});

test("phone: the sheet's buttons stay clear of the owner's chat bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installCatalogue(page, { chatBar: true });
  await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
  const bar = page.locator('.executor-chat-bar');
  await expect(bar).toBeVisible();
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const apply = page.getByRole('button', { name: 'Apply filters' });
  await expect
    .poll(async () => (await apply.boundingBox())!.y + (await apply.boundingBox())!.height)
    .toBeLessThanOrEqual((await bar.boundingBox())!.y);
  await page.getByRole('checkbox', { name: '2D Character Pack 2', exact: true }).check();
  await apply.click();
  await expect(cards(page)).toHaveCount(2);
});

/** Opens the window of the first of many cards, so that the browser goes on under the chat bar. */
async function openFirstCard(page: Page) {
  await expect(cards(page)).toHaveCount(40);
  await cards(page).first().click();
  await imagesLoaded(page, '.asset-browser-review-dialog img');
  return page.getByRole('dialog');
}
const bottomOf = async (part: Locator) => {
  const { y, height } = (await part.boundingBox())!;
  return y + height;
};

test("an asset's window stays clear of the owner's chat bar, however tall the page is", async ({ page }) => {
  await installCatalogue(page, { chatBar: true, copies: 8 });
  await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
  await expect(ownerBar(page)).toBeVisible();
  // The steps are smaller than the bar, so at one of the heights the window fits in the browser but not above the bar.
  for (let height = 700; height <= 1180; height += 40) {
    await page.setViewportSize({ width: 1180, height });
    const review = await openFirstCard(page);
    await expect.poll(() => bottomOf(review)).toBeLessThanOrEqual((await ownerBar(page).boundingBox())!.y);
    await page.keyboard.press('Escape');
    await expect(review).toHaveCount(0);
  }
});

// At 780 px the window moves up. At 480 px it is already at the top of the browser, so it gets shorter.
for (const height of [780, 480])
  test(`an asset's window makes room for a chat bar that comes later at ${height} px`, async ({ page }) => {
    await page.setViewportSize({ width: 1180, height });
    await installCatalogue(page, { chatBar: true, copies: 8 });
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/api/v1/me/executor/thread', async (route) => {
      await answered;
      await route.fulfill({ json: {} });
    });
    // The app reports these as crashes, also the browser's own about sizes that change while it reports others.
    await page.addInitScript(() =>
      addEventListener('error', ({ message }) => document.documentElement.setAttribute('data-error', message)),
    );
    await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
    const review = await openFirstCard(page);
    const before = await bottomOf(review);
    answer();
    const bar = (await ownerBar(page).boundingBox())!.y;
    expect(before).toBeGreaterThan(bar);
    await expect.poll(() => bottomOf(review)).toBeLessThanOrEqual(bar);
    await expect(page.locator('html')).not.toHaveAttribute('data-error');
  });

test("phone: an asset's window starts at the top of the browser when it fits on neither side of its card", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await installCatalogue(page, { chatBar: true, copies: 8 });
  await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
  await expect(ownerBar(page)).toBeVisible();
  const review = await openFirstCard(page);
  const { y } = (await page.locator('.glass-asset-browser').boundingBox())!;
  await expect.poll(async () => (await review.boundingBox())!.y).toBeCloseTo(y, 0);
});

test('turning the phone swaps the open sheet for the rail', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installCatalogue(page);
  await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Filter' })).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByRole('dialog', { name: 'Filter' })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'SSI 2D Character Pack 2' })).toBeAttached();
  await attachState(page, testInfo, 'landscape');
});

/** Spreads two fingers about the middle of the picture, as a real pinch does: Chromium's own touch events. */
async function pinch(page: Page, target: Locator, from: number, to: number) {
  const { x, y, width, height } = (await target.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  const fingers = (spread: number) =>
    [-1, 1].map((side, id) => ({ id, x: x + width / 2 + (side * spread) / 2, y: y + height / 2 }));
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(from) });
  for (let step = 1; step <= 5; step++) {
    const touchPoints = fingers(from + ((to - from) * step) / 5);
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints });
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test.describe(`at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true });

    test("an asset's picture opens full screen, zooms with two fingers and closes back", async ({ page }, testInfo) => {
      await installCatalogue(page, { chatBar: true });
      await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
      await expect(cards(page)).toHaveCount(5);
      await cards(page).first().click();
      const review = page.locator('.asset-browser-review-dialog');
      const picture = review.getByRole('button', { name: /^Full screen, / });
      await imagesLoaded(page, '.asset-browser-review-dialog img');
      await attachState(page, testInfo, 'window');
      const url = page.url();
      const viewer = page.locator('.review-viewer-root');
      const image = viewer.locator('.ogm-map-image');
      const widthOfImage = async () => (await image.boundingBox())!.width;

      await picture.click();
      await imagesLoaded(page, '.review-viewer-root img');
      await expect.poll(() => viewer.boundingBox()).toEqual({ x: 0, y: 0, ...viewport });
      // Above the review window and the owner's chat bar, down to the bottom edge.
      for (const y of [viewport.height / 2, viewport.height - 4])
        expect(await viewer.evaluate((node, top) => node.contains(document.elementFromPoint(20, top)), y)).toBe(true);
      // The whole picture shows at first, as large as the screen lets it.
      const whole = await widthOfImage();
      expect(whole).toBeCloseTo(Math.min(viewport.width, viewport.height), -2);
      await attachState(page, testInfo, 'full-screen');
      await pinch(page, image, 80, 200);
      await expect.poll(widthOfImage).toBeGreaterThan(whole * 2);
      await attachState(page, testInfo, 'zoomed');
      await pinch(page, image, 200, 60);
      await expect.poll(widthOfImage).toBeCloseTo(whole, 0);

      await viewer.getByRole('button', { name: 'Close' }).click();
      await expect(viewer).toHaveCount(0);
      await expect(picture).toBeFocused();

      await picture.press('Enter');
      await expect(viewer).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(viewer).toHaveCount(0);
      await expect(review).toBeVisible();
      await expect(picture).toBeFocused();

      await picture.click();
      await expect(viewer).toBeVisible();
      await page.goBack();
      await expect(viewer).toHaveCount(0);
      await expect(review).toBeVisible();
      await expect(picture).toBeFocused();
      expect(page.url()).toBe(url);

      // The other ways of closing gave their history entry back: one more Back leaves the catalogue level.
      await expect(review.getByRole('button', { name: 'Details' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(review).toHaveCount(0);
      await page.getByRole('button', { name: 'Select several' }).click();
      await page
        .getByRole('checkbox', { name: /^Select / })
        .first()
        .click();
      await expect(page.getByRole('group', { name: 'Asset selection' })).toBeVisible();
    });
  });
}

test('sideways: the arrow keys go through the pack checkboxes to the count of thumbs', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await installCatalogue(page);
  await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
  await expect(cards(page)).toHaveCount(5);
  await page.getByRole('button', { name: /^Review Player/ }).click();
  const review = page.getByRole('dialog', { name: 'Player' });
  await review.getByRole('button', { name: /thumbs up/i }).click();
  await review.getByRole('button', { name: 'Done' }).click();
  const ratings = page.getByRole('button', { name: /^Edit ratings/ });
  await expect(ratings).toBeVisible();
  await page.locator('.asset-browser-audio-rail').getByRole('checkbox').first().focus();
  await expect(async () => {
    await page.keyboard.press('ArrowDown');
    await expect(ratings).toBeFocused({ timeout: 100 });
  }).toPass({ timeout: 10_000 });
});

import { expect, test, type Page, type TestInfo } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

for (const { step, title } of [
  { step: 'genre', title: 'Genre' },
  { step: 'adjust', title: 'Assets' },
  { step: 'sound', title: 'Music and sound' },
  { step: 'logo', title: 'Logo' },
]) {
  for (const viewport of [
    { name: 'portrait', width: 390, height: 844 },
    { name: 'landscape', width: 844, height: 390 },
  ]) {
    test(`${title} has the canvas header in ${viewport.name}`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await installAuthRoutes(page, { signedIn: true, github: 'kim' });
      await installNewRoutes(page);
      await page.goto(`/new?test&step=${step}`, { waitUntil: 'domcontentloaded' });
      const header = page.locator('.new-game-screen > header, .new-logo-step > header');
      const heading = header.getByRole('heading', { name: title, exact: true });
      const back = header.getByRole('button', { name: 'Back', exact: true });
      await expect(heading).toBeVisible();
      await expect(back).toBeVisible();
      await attachState(page, testInfo, `${step}-${viewport.name}`);
      await expect(
        page.locator('.studio-logo:visible, .studio-menu-control:visible, .studio-scroll-edge:visible'),
      ).toHaveCount(0);
      const [backBox, headingBox] = await Promise.all([back.boundingBox(), heading.boundingBox()]);
      expect(backBox!.x).toBeCloseTo(14, 0);
      expect(backBox!.width).toBe(44);
      expect(Math.abs(backBox!.y + backBox!.height / 2 - headingBox!.y - headingBox!.height / 2)).toBeLessThan(16);
      if (step === 'sound' && viewport.name === 'landscape') {
        expect(backBox!.y).toBeCloseTo(12, 0);
      }
      if (step === 'genre' || (viewport.name === 'portrait' && step !== 'adjust')) {
        await expect(page.getByRole('button', { name: 'Skip', exact: true })).toHaveCSS(
          'background-color',
          'rgba(57, 54, 67, 0.5)',
        );
      }
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(heading).toBeVisible();
      await expect(back).toBeVisible();
      await expect(page.locator('.studio-logo:visible, .studio-menu-control:visible')).toHaveCount(0);
    });
  }
}

test('Look detail does not show the studio logo or menu', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await page.goto('/new?test&step=family', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Isometric' }).dispatchEvent('click');
  await expect(page.locator('.new-style-detail')).toBeVisible();
  await expect(page.locator('.studio-logo:visible, .studio-menu-control:visible')).toHaveCount(0);
  const back = page.getByRole('button', { name: 'Back', exact: true });
  await expect(back).toBeVisible();
  expect((await back.boundingBox())!.y).toBeCloseTo(12, 0);
  await attachState(page, testInfo, 'look-detail-portrait');
  await back.click();
  await expect(page.getByRole('heading', { name: 'Vibe' })).toBeVisible();
});

test('sound effects, pack filters, and review retain their controls', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  const track = {
    id: 'fixture:chime',
    title: 'Chime',
    kind: 'sfx',
    pack: { id: 'arcade-fx', title: 'Arcade FX' },
    rights: { uses: ['in-game'] },
    previews: {},
  };
  await page.route('**/api/catalog/packs', (route) =>
    route.fulfill({ json: { packs: [{ ...track.pack, license: 'CC0', rights: track.rights }] } }),
  );
  await page.route('**/api/catalog/browser', (route) => {
    const { path } = route.request().postDataJSON() as { path: string[] };
    const category = path.length === 1 ? { id: 'sfx', label: 'Effects' } : { id: 'combat', label: 'Combat' };
    return route.fulfill({
      json: {
        trail: [],
        categories: path[0] === 'audio' && path.length < 3 ? [{ ...category, count: 1, packs: 1, samples: [] }] : [],
        packs: { 'arcade-fx': 1 },
        assets: path.length === 3 ? [track] : [],
        nextCursor: null,
      },
    });
  });
  await page.goto('/new?test&step=sound', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Music and sound' })).toBeVisible();
  await expect(page.locator('.studio-logo:visible, .studio-menu-control:visible')).toHaveCount(0);
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const filters = page.getByRole('dialog', { name: 'Filter' });
  const pack = filters.getByRole('checkbox', { name: 'Arcade FX', exact: true });
  await pack.check();
  await expect(pack).toBeChecked();
  await attachState(page, testInfo, 'sound-filters-portrait');
  await filters.getByRole('button', { name: 'Apply filters' }).click();
  await expect(filters).toHaveCount(0);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(
    page.getByRole('complementary', { name: 'Sound filters' }).getByRole('checkbox', { name: 'Arcade FX' }),
  ).toBeChecked();
  await attachState(page, testInfo, 'sound-filters-landscape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Effects, 1 assets' }).click();
  await page.getByRole('button', { name: 'Combat, 1 assets' }).click();
  await expect(page.getByRole('checkbox', { name: 'Select Chime' })).toBeVisible();
  await page.getByRole('button', { name: 'Review Chime' }).click();
  const review = page.getByRole('dialog', { name: 'Chime' });
  await expect(review.getByRole('button', { name: 'Thumbs up' })).toBeVisible();
  await attachState(page, testInfo, 'sound-review-portrait');
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(review.getByRole('button', { name: 'Thumbs up' })).toBeVisible();
  await attachState(page, testInfo, 'sound-review-landscape');
});

async function attachState(page: Page, testInfo: TestInfo, name: string) {
  const screenshot = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path: screenshot, animations: 'disabled' });
  await testInfo.attach(name, { path: screenshot, contentType: 'image/png' });
}

test('Genre tiles sit on the NgGenre board grid', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the test sets its viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await page.goto('/new?test&step=genre', { waitUntil: 'domcontentloaded' });
  const tiles = page.locator('.new-option-grid > button');
  await expect(tiles).toHaveCount(16);
  const boxes = await tiles.evaluateAll((elements) =>
    elements.map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    }),
  );
  // NgGenre.dc.html: left 14, top 104, three 114px columns, 92px rows, 10px gaps.
  expect(boxes).toEqual(boxes.map((_, index) => [14 + (index % 3) * 124, 104 + Math.floor(index / 3) * 102, 114, 92]));

  await page.setViewportSize({ width: 844, height: 390 });
  const [last, hint] = await Promise.all([
    tiles.last().boundingBox(),
    page.locator('.new-genre-capacity').boundingBox(),
  ]);
  expect(last!.y + last!.height).toBeLessThanOrEqual(hint!.y);
});

test('Genre choices remain reachable above the actions on short screens', async ({ page }, testInfo) => {
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await page.goto('/new?test&step=genre', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.studio-logo:visible, .studio-menu-control:visible')).toHaveCount(0);
  const tabletop = page.getByRole('button', { name: 'Tabletop', exact: true });
  const actions = page.locator('.new-genre-actions');
  for (const viewport of [
    { width: 390, height: 640 },
    { width: 320, height: 568 },
    { width: 480, height: 320 },
  ]) {
    await page.setViewportSize(viewport);
    await tabletop.scrollIntoViewIfNeeded();
    const [tile, footer] = await Promise.all([tabletop.boundingBox(), actions.boundingBox()]);
    expect(tile!.y + tile!.height).toBeLessThanOrEqual(footer!.y);
    await tabletop.click();
    await expect(tabletop).toHaveAttribute('aria-pressed', 'true');
    if (viewport.width === 390) await attachState(page, testInfo, 'genre-short-portrait');
    await tabletop.click();
  }
});

test('New Game actions remain clickable above the Executor chat', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await page.route('**/api/v1/me/executor/thread', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/me/executor/thread/messages?*', (route) =>
    route.fulfill({ json: { messages: [], queued: [], next_after: 0 } }),
  );
  for (const step of ['genre', 'adjust', 'sound', 'logo']) {
    await page.goto(`/new?test&step=${step}`, { waitUntil: 'domcontentloaded' });
    /* NgLogo has its own composer and no Executor bar (#3049). */
    if (step === 'logo') await expect(page.locator('.executor-chat-bar')).toHaveCount(0);
    else await expect(page.locator('.executor-chat-bar')).toBeVisible();
    const controls = page.locator(
      '.new-genre-actions button, .new-game-asset-step:has(.new-head-next) .new-game-head button, .new-game-foot button, .new-logo-actions button',
    );
    await expect(controls).toHaveCount(2);
    for (const control of await controls.all()) {
      await expect(control).toBeVisible();
      await control.click({ trial: true, timeout: 3_000 });
    }
    if (step === 'sound') await attachState(page, testInfo, 'sound-with-executor-chat');
  }
});

test('Skip retains the light theme button fill', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await page.goto('/new?test&step=sound', { waitUntil: 'domcontentloaded' });
  const skip = page.getByRole('button', { name: 'Skip', exact: true });
  await expect(skip).toHaveCSS('background-color', 'rgba(57, 54, 67, 0.5)');
  for (const theme of ['light', 'prism']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.ogmTheme = value;
    }, theme);
    await expect(skip).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.6)');
    await attachState(page, testInfo, `sound-${theme}`);
  }
});

test('Assets detail remains full width and returns to the browser', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page, 'model');
  await page.goto('/new?test&step=adjust', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.studio-logo:visible, .studio-menu-control:visible')).toHaveCount(0);
  await page.getByRole('button', { name: /^Pixel Art,/ }).click();
  await page.getByRole('button', { name: /^SSI \(SmallScaleInt\),/ }).click();
  await page.getByRole('button', { name: /^Characters,/ }).click();
  await page.getByRole('button', { name: 'Review Knight' }).click();
  await page.getByRole('dialog', { name: 'Knight' }).getByRole('button', { name: 'Details' }).click();
  const detail = page.locator('.ogm-catalogue-detail');
  await expect(detail).toBeVisible();
  const [detailBox, backBox] = await Promise.all([
    detail.boundingBox(),
    detail.locator('header button').first().boundingBox(),
  ]);
  expect(detailBox!.x).toBe(0);
  expect(detailBox!.width).toBe(390);
  expect(backBox!.x).toBe(14);
  await attachState(page, testInfo, 'assets-detail-portrait');
  await detail.locator('header button').first().click();
  await expect(page.getByRole('heading', { name: 'Assets', exact: true })).toBeVisible();
});

for (const viewport of [
  { width: 844, height: 390 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]) {
  test(`the choices and Next share the page at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'this test sets the viewport');
    await page.setViewportSize(viewport);
    await installAuthRoutes(page, { signedIn: true, github: 'kim' });
    await installNewRoutes(page);
    for (const step of ['vibe', 'family', 'world', 'players']) {
      await page.goto(`/new?test&step=${step}`, { waitUntil: 'domcontentloaded' });
      const grid = page.locator('.new-option-grid');
      await expect(grid.getByRole('button').first()).toBeVisible();
      const box = async (locator: ReturnType<typeof page.locator>) => (await locator.boundingBox())!;
      const [next, back, choices, last] = [
        await box(page.getByRole('button', { name: 'Next', exact: true })),
        await box(page.getByRole('button', { name: 'Back', exact: true })),
        await box(grid),
        await box(grid.getByRole('button').last()),
      ];
      const skip = page.getByRole('button', { name: 'Skip', exact: true });
      if (viewport.height <= 480) {
        /* NgSoundALandscape: the round Next in the header, level with Back, and no Skip. */
        await expect(skip).toBeHidden();
        expect([next.width, next.height], step).toEqual([44, 44]);
        expect(next.y, step).toBeCloseTo(back.y, 0);
        expect(viewport.width - next.x - next.width, step).toBeCloseTo(back.x, 0);
        expect(last.y + last.height, step).toBeLessThanOrEqual(viewport.height);
      } else {
        expect((await box(skip)).x, step).toBeCloseTo(choices.x, 0);
        expect(next.x + next.width, step).toBeCloseTo(choices.x + choices.width, 0);
        expect(last.y + last.height, step).toBeLessThanOrEqual(next.y);
      }
    }
  });
}

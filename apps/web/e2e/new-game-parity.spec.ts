import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

import { attachComparison, prototypeThresholds } from './support/visual-compare';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

test('Adjust preserves set and pack preferences from phone to desktop and Summary', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets each viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await page.goto('/new?step=adjust');

  const sets = page.locator('.adjust-groups');
  const next = page.getByRole('button', { name: 'Next', exact: true });
  const wantSet = sets.getByRole('button', { name: 'Want SmallScaleInt', exact: true });
  await expect(wantSet).toBeInViewport();
  await wantSet.click();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(wantSet).toBeInViewport();
  expect((await next.boundingBox())!.y).toBeLessThan(80);

  await page.setViewportSize({ width: 1440, height: 900 });
  await sets.getByRole('button', { name: 'Open SmallScaleInt', exact: true }).click();
  const detail = page.getByRole('region', { name: 'SmallScaleInt', exact: true });
  await expect(page.getByRole('region', { name: 'Your answers' })).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Want SmallScaleInt', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await detail.getByRole('button', { name: "Don't want Knight" }).click();

  const header = page.locator('.new-game-head');
  const wantFromHeader = header.getByRole('button', { name: 'Want SmallScaleInt', exact: true });
  const avoidFromHeader = header.getByRole('button', { name: "Don't want SmallScaleInt", exact: true });
  const setHeading = header.getByRole('heading', { name: 'SmallScaleInt', exact: true, level: 1 });
  await page.setViewportSize({ width: 480, height: 320 });
  await expect(setHeading).toBeInViewport();
  await avoidFromHeader.click();
  await expect(avoidFromHeader).toHaveAttribute('aria-pressed', 'true');
  await wantFromHeader.click();
  await expect(next).toBeInViewport();

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(setHeading).toBeInViewport();
  await expect(wantFromHeader).toBeInViewport();

  await page.setViewportSize({ width: 390, height: 500 });
  await expect(wantFromHeader).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(detail).toBeHidden();
  await expect(setHeading).toBeVisible();
  await expect(page.getByRole('button', { name: "Don't want Knight" })).toHaveAttribute('aria-pressed', 'true');
  await next.click();
  await expect(page).toHaveURL(/step=summary/);
  await expect(page.getByLabel('Sprites: 0')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Wanted', exact: true })).toContainText('SmallScaleInt');
  await expect(page.getByRole('region', { name: 'Not wanted' })).toContainText('Knight');
  await page.getByRole('button', { name: 'Adjust', exact: true }).click();
  await expect(wantSet).toHaveAttribute('aria-pressed', 'true');
});

async function openFonts(page: Page) {
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  const faces = [
    { id: 'alder-regular', family: 'Alder', category: 'serif', italic: false },
    { id: 'alder-italic', family: 'Alder', category: 'serif', italic: true },
    { id: 'tilia-regular', family: 'Tilia', category: 'sans', italic: false },
  ];
  await page.route('**/api/catalog/assets?kind=font&*', (route) =>
    route.fulfill({
      json: {
        assets: faces.map(({ id, family, category, italic }) => ({
          id,
          title: family,
          pack: { id: 'local', title: 'Local test fonts' },
          license: 'OFL',
          rights: { uses: ['in-game'] },
          font: { family, style: italic ? 'Italic' : 'Regular', weight: 400, italic, categories: [category] },
          previews: { source: `/api/catalog/assets/${id}/media/source` },
        })),
        nextCursor: null,
      },
    }),
  );
  await page.route('**/api/catalog/assets/*/media/source', (route) => route.fulfill({ status: 404 }));
  await page.goto('/new?step=fonts');
}

test('phone font search, filter and picks keep the preview and next action in view', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets the viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await openFonts(page);

  const title = page.getByRole('region', { name: 'Title font' });
  const preview = page.getByRole('img', { name: 'New game. Your game' });
  const titleSearch = title.getByRole('textbox', { name: 'Search title fonts' });
  await expect(preview).toHaveCSS('height', '188px');
  await titleSearch.fill('Alder');
  await expect(title.getByRole('button', { name: 'Tilia' })).toHaveCount(0);
  await title.getByRole('button', { name: 'Alder' }).click();
  await title.getByRole('button', { name: 'Clear title font search' }).click();
  await expect(titleSearch).toBeFocused();
  await expect(titleSearch).toHaveValue('');
  await expect(title.getByRole('button', { name: 'Alder' })).toHaveAttribute('aria-pressed', 'true');

  const gameText = page.getByRole('region', { name: 'Game text font' });
  const serif = gameText.getByRole('button', { name: 'Serif' });
  await serif.click();
  await expect(serif).toHaveAttribute('aria-pressed', 'true');
  await expect(serif).toHaveCSS('box-shadow', /inset/);
  await expect(gameText.getByRole('button', { name: 'Tilia' })).toHaveCount(0);
  await gameText.getByRole('button', { name: 'Alder' }).click();
  const italic = gameText.getByRole('button', { name: 'Italic Game text' });
  await italic.click();
  await expect(italic).toHaveAttribute('aria-pressed', 'true');
  await expect(preview).toBeInViewport({ ratio: 0.98 });
  await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 0.98 });
});

test('landscape font panes retain independent state and expand side by side on desktop', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets both viewports');
  await page.setViewportSize({ width: 844, height: 390 });
  await openFonts(page);

  const slots = page.getByRole('group', { name: 'Font to edit' });
  const title = page.getByRole('region', { name: 'Title font' });
  const gameText = page.getByRole('region', { name: 'Game text font' });
  const preview = page.getByRole('img', { name: 'New game. Your game' });
  await expect(title).toBeVisible();
  await expect(gameText).toBeHidden();
  await expect(slots.getByRole('button', { name: 'Title' })).toHaveAttribute('aria-pressed', 'true');
  await expect(preview).toHaveCSS('width', '330px');
  await expect(title.getByRole('button', { name: 'Alder' })).toBeInViewport({ ratio: 0.98 });
  const columns = await title
    .locator('.new-font-grid')
    .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
  expect(columns).toBe(4);

  await title.getByRole('textbox', { name: 'Search title fonts' }).fill('Alder');
  await title.getByRole('button', { name: 'Alder' }).click();
  await slots.getByRole('button', { name: 'Game text' }).click();
  await expect(title).toBeHidden();
  await gameText.getByRole('textbox', { name: 'Search game text fonts' }).fill('Tilia');
  await gameText.getByRole('button', { name: 'Tilia' }).click();

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(slots).toBeHidden();
  await expect(title.getByRole('textbox', { name: 'Search title fonts' })).toHaveValue('Alder');
  await expect(title.getByRole('button', { name: 'Alder' })).toHaveAttribute('aria-pressed', 'true');
  await expect(gameText.getByRole('textbox', { name: 'Search game text fonts' })).toHaveValue('Tilia');
  await expect(gameText.getByRole('button', { name: 'Tilia' })).toHaveAttribute('aria-pressed', 'true');
  await expect(preview).toHaveCSS('height', '260px');
  await expect(preview.locator('.new-font-preview-title')).toHaveCSS('font-size', '72px');
  const [desktopTitle, desktopText] = await Promise.all([title.boundingBox(), gameText.boundingBox()]);
  expect(desktopTitle!.y).toBeCloseTo(desktopText!.y, 0);
  expect(desktopTitle!.x + desktopTitle!.width).toBeLessThan(desktopText!.x);
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page).toHaveURL(/step=sound/);
});

// NgGenre supersedes studio-v0's creation artboard. The left panel contains the released artwork.
test('phone Genre matches the released canvas', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets the exact reference viewport');
  const viewport = { width: 390, height: 844 };
  await page.setViewportSize(viewport);
  await installAuthRoutes(page, { signedIn: true });
  await installNewRoutes(page);
  await page.goto('/new?step=genre');
  for (const name of ['Adventure', 'RPG']) {
    await page.getByRole('button', { name, exact: true }).click();
  }
  const path = fileURLToPath(new URL('../../../docs/review-parity/new-game-2580/NgGenre-390x844.png', import.meta.url));
  const reference = await sharp(path)
    .extract({ left: 0, top: 0, ...viewport })
    .png()
    .toBuffer();
  const actual = await page.screenshot({ animations: 'disabled' });
  const score = await attachComparison(testInfo, 'genre-r5', reference, actual);
  expect(score).toBeLessThanOrEqual(prototypeThresholds['creation-option']);
});

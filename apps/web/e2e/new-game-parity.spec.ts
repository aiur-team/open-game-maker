import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

test('Assets preserves a selection from phone to desktop and Summary', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets each viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await page.goto('/new?step=adjust');

  const assets = page.getByRole('heading', { name: 'Assets', exact: true });
  const next = page.getByRole('button', { name: 'Next', exact: true });
  const knight = page.getByRole('button', { name: 'Knight', exact: true });
  await expect(assets).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Skip', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: /^SSI \(SmallScaleInt\),/ }).click();
  await page.getByRole('button', { name: /^Characters,/ }).click();
  await knight.click();

  const selection = page.getByRole('group', { name: 'Asset selection' });
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 480, height: 320 },
    { width: 844, height: 390 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(assets).toBeInViewport();
    await expect(next).toBeInViewport();
    await expect(selection).toBeInViewport();
    await expect(selection).toContainText('1 selected');
    await expect(knight).toHaveAttribute('aria-pressed', 'true');
  }

  await next.click();
  await expect(page).toHaveURL(/step=summary/);
  await expect(page.getByLabel('Sprites: 1')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Wanted', exact: true })).toContainText('Knight');
  await page.getByRole('button', { name: 'Adjust', exact: true }).click();
  await expect(assets).toBeInViewport();
  await expect(selection).toContainText('1 selected');
});

async function installSummaryChoices(page: Page) {
  const asset = (id: string, title: string, kind: 'sprite' | 'music') => ({
    id: `e2e:${id}`,
    title,
    kind,
    pack: { id: `e2e-${kind}`, title: kind === 'sprite' ? 'Characters' : 'Sounds' },
    license: 'CC0',
    rights: { uses: ['in-game', 'vision-input'], attribution: null },
    aiGenerated: false,
    previews: { thumb: `/api/catalog/assets/${encodeURIComponent(`e2e:${id}`)}/media/thumb` },
    usedIn: [],
  });
  const visual = [asset('knight', 'Knight', 'sprite'), asset('wizard', 'Wizard', 'sprite')];
  const sounds = [asset('rain', 'Rain', 'music'), asset('wind', 'Wind', 'music')];
  await page.route('**/api/catalog/browser', (route) => {
    const { path } = route.request().postDataJSON() as { path: string[] };
    const location = path.join('/');
    const next =
      location === 'visual/pixel'
        ? { id: 'smallscaleint', label: 'SSI (SmallScaleInt)' }
        : location === 'visual/pixel/smallscaleint'
          ? { id: 'characters', label: 'Characters' }
          : undefined;
    const assets = location === 'visual/pixel/smallscaleint/characters' ? visual : location === 'audio' ? sounds : [];
    return route.fulfill({
      json: {
        trail: [],
        categories: next ? [{ ...next, count: visual.length, packs: 1, samples: visual }] : [],
        packs: assets.length ? { [assets[0]!.pack.id]: assets.length } : {},
        assets,
        nextCursor: null,
      },
    });
  });
  for (const item of [...visual, ...sounds]) {
    await page.route(`**/api/catalog/assets/${encodeURIComponent(item.id)}`, (route) => route.fulfill({ json: item }));
  }
  await page.route('**/api/catalog/assets/*/media/thumb', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44"><rect width="44" height="44" fill="#458588"/></svg>',
    }),
  );
}

test('Summary groups wanted and unwanted choices on the dark canvas', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets the viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await installSummaryChoices(page);
  await page.goto('/new?step=adjust');
  // The edge shows only until the Assets header mounts; that header replaces it (#3137, #3388).
  await expect(page.getByRole('heading', { name: 'Assets', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.studio-scroll-edge')).toBeHidden();
  await page.getByRole('button', { name: /^SSI \(SmallScaleInt\),/ }).click();
  await page.getByRole('button', { name: /^Characters,/ }).click();
  await page.getByRole('button', { name: 'Knight', exact: true }).click();
  await page.getByRole('button', { name: 'Wizard', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Wanted', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  for (const name of ['Rain', 'Wind']) {
    await page.getByRole('button', { name: `Review ${name}`, exact: true }).click();
    await page.getByRole('button', { name: 'Thumbs down', exact: true }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Wanted', exact: true })).toBeVisible();
  await expect(page.locator('.studio-scroll-edge')).toBeHidden();

  for (const name of ['Wanted', 'Not wanted']) {
    const rows = page.getByRole('region', { name, exact: true }).locator('.srow');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveCSS('background-color', 'rgba(14, 13, 20, 0.3)');
    const surfaces = await rows.evaluateAll((elements) =>
      elements.map((element) => {
        const style = getComputedStyle(element);
        const { top, bottom, height } = element.getBoundingClientRect();
        return { top, bottom, height, radius: style.borderRadius };
      }),
    );
    // NgSummary.dc.html: 62px rows (44px art, 8px padding, 1px edges) joined into one card; disliked sounds have no art.
    const height = name === 'Wanted' ? 62 : 60;
    expect(surfaces.map((surface) => surface.height)).toEqual([height, height]);
    expect(surfaces[1]!.top).toBeCloseTo(surfaces[0]!.bottom, 1);
    expect(surfaces.map(({ radius }) => radius)).toEqual(['16px 16px 0px 0px', '0px 0px 16px 16px']);
    await page.keyboard.press('Tab');
    await rows.first().focus();
    await expect(rows.first()).toHaveCSS('outline-style', 'solid');
    await expect(rows.first()).toHaveCSS('z-index', '1');
    await expect(rows.first()).toHaveCSS('outline-offset', '-3px');
  }
  // The board's tiles start at 100px in three columns; its first row card starts at 246px.
  const tiles = await page.locator('.cnt-t').evaluateAll((elements) =>
    elements.map((element) => {
      const { x, y, height } = element.getBoundingClientRect();
      return [x, y, height].map(Math.round);
    }),
  );
  expect(tiles.map(([, y, height]) => [y, height])).toEqual([
    ...Array.from({ length: 3 }, () => [100, 48]),
    ...Array.from({ length: 3 }, () => [156, 48]),
  ]);
  expect((await page.locator('.srow').first().boundingBox())!.y).toBeCloseTo(246, 0);
  await testInfo.attach('Summary: wanted and not wanted', { body: await page.screenshot(), contentType: 'image/png' });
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
    .locator('.tiles')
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
  await expect(preview.locator('.ttl')).toHaveCSS('font-size', '72px');
  const [desktopTitle, desktopText] = await Promise.all([title.boundingBox(), gameText.boundingBox()]);
  expect(desktopTitle!.y).toBeCloseTo(desktopText!.y, 0);
  expect(desktopTitle!.x + desktopTitle!.width).toBeLessThan(desktopText!.x);
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page).toHaveURL(/step=sound/);
});

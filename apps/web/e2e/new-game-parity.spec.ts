import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

test('Assets preserves a selection from phone to desktop and back from Music and sound', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets each viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await page.goto('/new?step=adjust');

  const assets = page.getByRole('heading', { name: 'Assets', exact: true });
  const next = page.getByRole('button', { name: 'Next', exact: true });
  const knight = page.getByRole('checkbox', { name: 'Select Knight', exact: true });
  await expect(assets).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Skip', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: /^Pixel Art,/ }).click();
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
  await expect(page).toHaveURL(/step=sound/);
  await expect(page.getByRole('heading', { name: 'Music and sound' })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(assets).toBeInViewport();
  await expect(selection).toContainText('1 selected');
});

async function installReviewChoices(page: Page, extras = 0) {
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
  const visual = [
    asset('knight', 'Knight', 'sprite'),
    asset('wizard', 'Wizard', 'sprite'),
    ...Array.from({ length: extras }, (_, index) => asset(`extra-${index}`, `Extra ${index}`, 'sprite')),
  ];
  const sounds = [asset('rain', 'Rain', 'music'), asset('wind', 'Wind', 'music')];
  await page.route('**/api/catalog/browser', (route) => {
    const { path } = route.request().postDataJSON() as { path: string[] };
    const location = path.join('/');
    const next =
      location === 'visual'
        ? { id: 'pixel', label: 'Pixel art' }
        : location === 'visual/pixel'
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

test('assets that scroll under the selection bar never take its taps', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await installReviewChoices(page, 60);
  await page.goto('/new?step=adjust');
  for (const name of [/^Pixel Art,/, /^SSI \(SmallScaleInt\),/, /^Characters,/]) {
    await page.getByRole('button', { name }).click();
  }
  await page.getByRole('checkbox', { name: 'Select Knight', exact: true }).click();
  const taken = await page.getByRole('group', { name: 'Asset selection' }).evaluate((bar) => {
    const list = document.querySelector('.asset-browser-body')!;
    const { left, right, top, height } = bar.getBoundingClientRect();
    for (let scrollTop = 0; scrollTop < 240; scrollTop += 8) {
      list.scrollTop = scrollTop;
      if (Math.abs(list.scrollTop - scrollTop) > 1) return 'the list did not scroll';
      for (let x = left + 20; x < right - 20; x += 8)
        if (!bar.contains(document.elementFromPoint(x, top + height / 2))) return 'an asset is on top';
    }
    return undefined;
  });
  expect(taken).toBeUndefined();
});

test('short albums leave no hole beside long ones, and the last pack clears the totals', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets the viewport');
  await page.setViewportSize({ width: 1440, height: 900 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  const packs = { Short: 2, Long: 12, Next: 3 } as Record<string, number>;
  for (let index = 1; index <= 24; index++) packs[`Single ${index}`] = 1;
  const assets = Object.entries(packs).flatMap(([pack, count]) =>
    Array.from({ length: count }, (_, index) => ({
      id: `e2e:${pack}-${index + 1}`,
      title: `${pack} track ${index + 1}`,
      kind: 'music',
      pack: { id: pack, title: pack },
      license: 'CC0',
      rights: { uses: ['in-game'], attribution: null },
      aiGenerated: false,
      previews: {},
      usedIn: [],
    })),
  );
  await page.route('**/api/catalog/browser', (route) =>
    route.fulfill({ json: { trail: [], categories: [], packs, assets, nextCursor: null } }),
  );
  await page.goto('/new?step=sound');

  const albumBox = async (name: string) => (await page.getByRole('group', { name, exact: true }).boundingBox())!;
  await expect(page.getByRole('group', { name: 'Next', exact: true })).toBeVisible();
  const [short, long, next] = [await albumBox('Short'), await albumBox('Long'), await albumBox('Next')];
  expect(long.x).toBeGreaterThan(short.x + short.width);
  expect(next.x).toBe(short.x);
  expect(next.y).toBeGreaterThan(short.y + short.height);
  expect(next.y - short.y - short.height).toBeLessThan(24);

  await page.getByRole('button', { name: 'Review Short track 1', exact: true }).click();
  await page.getByRole('button', { name: 'Thumbs up', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const filters = page.getByRole('complementary', { name: 'Sound filters' });
  await filters.evaluate((rail) => (rail.scrollTop = rail.scrollHeight));
  const lastPack = (await filters.getByRole('checkbox').last().boundingBox())!;
  const totals = (await page.getByRole('group', { name: 'Sound reviews' }).boundingBox())!;
  expect(lastPack.y + lastPack.height).toBeLessThan(totals.y);
});

test('Assets and Music and sound retain independent review choices', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets the viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await installReviewChoices(page);
  await page.goto('/new?step=adjust');
  for (const name of [/^Pixel Art,/, /^SSI \(SmallScaleInt\),/, /^Characters,/]) {
    await page.getByRole('button', { name }).click();
  }
  const wizard = page.getByRole('checkbox', { name: 'Select Wizard', exact: true });
  await wizard.click();
  await page.getByRole('button', { name: 'Review Knight', exact: true }).click();
  await page.getByRole('button', { name: 'Thumbs up', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Knight' });
  await dialog.getByRole('textbox', { name: 'Note' }).fill('Keep this knight');
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(dialog.locator('.asset-browser-review-note')).toBeInViewport({ ratio: 1 });
  const done = dialog.getByRole('button', { name: 'Done', exact: true });
  await expect(done).toBeInViewport({ ratio: 1 });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await done.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: /Review Knight, thumbs up/ })).toBeVisible();
  await expect(wizard).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Asset selection' })).toContainText('1 selected');
  await expect(page.getByRole('button', { name: /^Details for/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear the selection' }).click();
  const totals = page.getByRole('group', { name: 'Asset reviews' });
  await expect(totals).toBeInViewport();
  const totalsBox = (await totals.boundingBox())!;
  const browserBox = (await page.locator('.glass-asset-browser').boundingBox())!;
  expect(totalsBox.width).toBeLessThan(195);
  expect(totalsBox.x).toBeLessThanOrEqual(browserBox.x + 20);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Music and sound' })).toBeVisible();
  await page.getByRole('button', { name: 'Review Rain', exact: true }).click();
  await page.getByRole('button', { name: 'Thumbs down', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: /Review Rain, thumbs down/ })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('button', { name: /Review Knight, thumbs up/ })).toBeVisible();
  await testInfo.attach('Assets: retained review', { body: await page.screenshot(), contentType: 'image/png' });
});

async function openFonts(page: Page, extraFaces = 0) {
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  const faces = [
    { id: 'alder-regular', family: 'Alder', category: 'serif', italic: false },
    { id: 'alder-italic', family: 'Alder', category: 'serif', italic: true },
    { id: 'tilia-regular', family: 'Tilia', category: 'sans', italic: false },
    ...Array.from({ length: extraFaces }, (_, index) => ({
      id: `sample-${index}`,
      family: `Sample ${index}`,
      category: 'display',
      italic: false,
    })),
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

test('phone font search, filter and picks keep the one preview and next action in view', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets the viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await openFonts(page);

  const gameText = page.getByRole('region', { name: 'Game text font' });
  const preview = page.getByRole('img', { name: 'Quest updated' });
  const search = gameText.getByRole('textbox', { name: 'Search game text fonts' });
  await expect(page.getByRole('region', { name: 'Title font' })).toHaveCount(0);
  await expect(preview).toHaveCSS('height', '188px');
  await expect(preview.locator('.sb')).toHaveCSS('font-size', '16px');
  await search.fill('Alder');
  await expect(gameText.getByRole('button', { name: 'Tilia' })).toHaveCount(0);
  await gameText.getByRole('button', { name: 'Alder' }).click();
  await gameText.getByRole('button', { name: 'Clear game text font search' }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(gameText.getByRole('button', { name: 'Alder' })).toHaveAttribute('aria-pressed', 'true');
  const bold = gameText.getByRole('button', { name: 'Bold Game text' });
  await expect(bold).toBeDisabled();
  const serif = gameText.getByRole('button', { name: 'Serif' });
  await serif.click();
  await expect(serif).toHaveAttribute('aria-pressed', 'true');
  await expect(serif).toHaveCSS('box-shadow', /inset/);
  await expect(gameText.getByRole('button', { name: 'Tilia' })).toHaveCount(0);
  const italic = gameText.getByRole('button', { name: 'Italic Game text' });
  await italic.click();
  await expect(italic).toHaveAttribute('aria-pressed', 'true');
  await expect(preview).toBeInViewport({ ratio: 0.98 });
  await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 0.98 });
});

test('one game text picker retains its selection from landscape to desktop', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this test sets both viewports');
  await page.setViewportSize({ width: 844, height: 390 });
  await openFonts(page, 24);
  const text = page.getByRole('region', { name: 'Game text font' });
  const preview = page.getByRole('img', { name: 'Quest updated' });
  await expect(text).toBeVisible();
  await expect(page.getByRole('group', { name: 'Font to edit' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
  for (const viewport of [
    { width: 844, height: 390 },
    { width: 1180, height: 820 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    const list = text.locator('.fonts');
    await expect(list).toBeVisible();
    const previewBox = (await preview.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(previewBox.x).toBeGreaterThan(viewport.width * 0.6);
    expect(previewBox.width).toBeLessThan(viewport.width * 0.3);
    expect(previewBox.y + previewBox.height).toBeLessThan(listBox.y);
    expect(listBox.width).toBeGreaterThan(viewport.width * 0.9);
    // Connected rows fit far more fonts on a screen than cards did.
    const fullyVisible = await list.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const rows = Array.from(element.querySelectorAll('.frow'), (row) => row.getBoundingClientRect());
      return rows.filter((row) => row.top >= bounds.top && row.bottom <= bounds.bottom).length;
    });
    expect(fullyVisible).toBeGreaterThanOrEqual(viewport.height < 480 ? 15 : 26);
    await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 1 });
  }
  const laterFont = text.getByRole('button', { name: 'Sample 9', exact: true });
  await laterFont.scrollIntoViewIfNeeded();
  await expect(laterFont).toBeInViewport({ ratio: 0.95 });
  await expect(preview).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 844, height: 390 });
  await text.getByRole('textbox', { name: 'Search game text fonts' }).fill('Tilia');
  await text.getByRole('button', { name: 'Tilia' }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(text.getByRole('textbox', { name: 'Search game text fonts' })).toHaveValue('Tilia');
  await expect(text.getByRole('button', { name: 'Tilia' })).toHaveAttribute('aria-pressed', 'true');
  await expect(preview).toHaveCSS('height', '106px');
  await expect(preview.locator('.sb')).toHaveCSS('font-size', '16px');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page).toHaveURL(/step=logo/);
});

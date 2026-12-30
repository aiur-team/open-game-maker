import { expect, test, type Locator, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';

const pack = 'synty-sidekick-goblin-fighters';
const trail = [
  { id: 'visual', label: 'Visual' },
  { id: 'lowpoly', label: 'Low poly' },
  { id: pack, label: 'SIDEKICK Goblin Fighters' },
  { id: 'characters', label: 'Characters' },
];
const music = [
  { id: 'audio', label: 'Audio' },
  { id: 'music', label: 'Music' },
  { id: 'chip', label: 'Chiptune' },
];
const longCategory = 'Goblin equipment, character models and other detailed supplies for the whole party';
const longCurrent = 'Goblin Equipment, Character Models And Other Detailed Supplies For The Whole Party';
const longTrail = [...trail.slice(0, 3), { id: 'long-characters', label: longCategory }];

test.use({ serviceWorkers: 'block' });

async function installCatalogue(page: Page) {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/catalog/packs', (route) =>
    route.fulfill({ json: { packs: [{ id: pack, title: 'SIDEKICK Goblin Fighters' }] } }),
  );
  await page.route('**/api/catalog/style-families', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/catalog/browser', (route) => {
    const { path } = route.request().postDataJSON() as { path: string[] };
    const labels =
      path[0] === 'medium-category'
        ? [{ id: 'medium-category', label: 'A Medium Category' }]
        : path[0] === 'long-category'
          ? [{ id: 'long-category', label: 'SIDEKICK Goblin Fighters' }]
          : path[0] === 'long-shallow-category'
            ? [{ id: 'long-shallow-category', label: longCategory }]
            : path[0] === 'audio'
              ? music
              : path.includes('long-characters')
                ? longTrail
                : trail;
    return route.fulfill({
      json: {
        trail: labels.slice(0, path.length),
        categories: [],
        assets: [],
        packs: { [pack]: 3 },
        nextCursor: null,
      },
    });
  });
}

async function expectBreadcrumbsInView(nav: Locator, labels: string[]) {
  const bounds = await nav.boundingBox();
  expect(bounds).not.toBeNull();
  let previousEnd = bounds!.x;
  for (const name of labels) {
    const box = await nav.getByRole('button', { name, exact: true }).boundingBox();
    expect(box).not.toBeNull();
    /* As on the board, a trail may scroll by its end margin, which takes the first crumb's padding, and a deep one by
       that crumb as well, before a name is shortened. */
    const padding = name === labels[0] && labels.length > 2 ? (labels.length > 3 ? 42 : 8) : 0;
    expect(box!.x + padding).toBeGreaterThanOrEqual(bounds!.x);
    expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 0.5);
    expect(box!.x + padding).toBeGreaterThanOrEqual(previousEnd);
    previousEnd = box!.x + box!.width;
  }
}

async function expectArrowKeysAtBoundaries(page: Page) {
  const boundaryKeys = await page.evaluate(() => {
    const nav = document.querySelector<HTMLElement>('.asset-browser-crumbs')!;
    const crumb = document.activeElement as HTMLElement;
    const seen: string[] = [];
    const listen = (event: KeyboardEvent) => {
      seen.push(event.key);
      event.stopPropagation();
    };
    document.addEventListener('keydown', listen);
    for (const [key, position] of [
      ['ArrowLeft', 0],
      ['ArrowRight', nav.scrollWidth],
    ] as const) {
      nav.scrollLeft = position;
      crumb.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    }
    document.removeEventListener('keydown', listen);
    return seen;
  });
  expect(boundaryKeys).toEqual(['ArrowLeft', 'ArrowRight']);
}

async function expectLongShallowBreadcrumbIsKeyboardScrollable(page: Page, nav: Locator) {
  await page.goto('/all/catalogue?browse=long-shallow-category');
  const longShallow = nav.getByRole('button', { name: longCurrent, exact: true });
  await expect(longShallow).toBeVisible();
  await page.keyboard.press('Tab');
  await longShallow.focus();
  await expect
    .poll(() =>
      longShallow
        .locator('span')
        .last()
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    )
    .toBe(true);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  await nav.evaluate((element) => (element.scrollLeft = 0));
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => nav.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  await expectArrowKeysAtBoundaries(page);
}

/* Name by name what the board of New Game's music step draws whole on a phone. */
async function expectMusicNamesWhole(page: Page, nav: Locator) {
  await page.goto('/all/catalogue?browse=audio&browse=music&browse=chip');
  for (const name of ['Music', 'Chiptune']) {
    const label = nav.getByRole('button', { name, exact: true }).locator('span').last();
    await expect(label).toBeVisible();
    expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
}

for (const width of [320, 390]) {
  test(`keeps deep catalogue breadcrumbs reachable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await installCatalogue(page);
    await page.goto(`/all/catalogue?${trail.map(({ id }) => `browse=${id}`).join('&')}`);

    const nav = page.getByRole('navigation', { name: 'Breadcrumbs' });
    const packCrumb = nav.getByRole('button', { name: 'SIDEKICK Goblin Fighters', exact: true });
    await expect(packCrumb).toBeVisible();
    await expectBreadcrumbsInView(nav, ['Assets', 'Low Poly', 'SIDEKICK Goblin Fighters', 'Characters']);
    const packLabel = packCrumb.locator('span').last();
    expect((await packLabel.boundingBox())!.width).toBeGreaterThanOrEqual(20);
    await page.keyboard.press('Tab');
    await packCrumb.focus();
    await expect.poll(() => packLabel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect
      .poll(async () => {
        const bounds = await nav.boundingBox();
        const box = await packCrumb.boundingBox();
        return !!bounds && !!box && box.x >= bounds.x - 1 && box.x + box.width <= bounds.x + bounds.width + 1;
      })
      .toBe(true);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    const staleScrolls = await page.evaluate(async () => {
      const crumb = document.querySelector<HTMLButtonElement>('button[aria-label="SIDEKICK Goblin Fighters"]')!;
      const filter = document.querySelector<HTMLButtonElement>('.asset-browser-tools button')!;
      const original = crumb.scrollIntoView;
      let calls = 0;
      crumb.scrollIntoView = () => calls++;
      crumb.focus();
      const focusVisible = crumb.matches(':focus-visible');
      filter.focus();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      crumb.scrollIntoView = original;
      return { calls, focusVisible };
    });
    expect(staleScrolls).toEqual({ calls: 0, focusVisible: true });
    await packLabel.hover();
    await page.mouse.wheel(300, 0);
    await expect.poll(() => packLabel.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    await packCrumb.click();
    await expect(packCrumb).toHaveAttribute('aria-current', 'page');
    await expect.poll(() => packLabel.evaluate((element) => element.scrollLeft)).toBe(0);
    await expectBreadcrumbsInView(nav, ['Assets', 'Visual', 'Low Poly', 'SIDEKICK Goblin Fighters']);
    await nav.getByRole('button', { name: 'Low Poly', exact: true }).click();
    await expect(nav.getByRole('button', { name: 'Low Poly', exact: true })).toHaveAttribute('aria-current', 'page');

    await page.goto(`/all/catalogue?${trail.map(({ id }) => `browse=${id}`).join('&')}`);
    await packCrumb.focus();
    await page.keyboard.press('Enter');
    await expect(packCrumb).toHaveAttribute('aria-current', 'page');
    await expect(packCrumb).toBeFocused();

    await page.goto('/all/catalogue?browse=long-category');
    await expect(nav.getByRole('button', { name: 'SIDEKICK Goblin Fighters', exact: true })).toBeVisible();
    await expectBreadcrumbsInView(nav, ['Assets', 'SIDEKICK Goblin Fighters']);

    await expectLongShallowBreadcrumbIsKeyboardScrollable(page, nav);

    await page.goto(`/all/catalogue?${longTrail.map(({ id }) => `browse=${id}`).join('&')}`);
    const longCrumb = nav.getByRole('button', { name: longCurrent, exact: true });
    await expect(longCrumb).toBeVisible();
    await expectBreadcrumbsInView(nav, ['Assets', 'Low Poly', 'SIDEKICK Goblin Fighters', longCurrent]);
    await page.keyboard.press('Tab');
    await longCrumb.focus();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    const initialScroll = await nav.evaluate((element) => {
      element.scrollLeft = 0;
      return element.scrollLeft;
    });
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => nav.evaluate((element) => element.scrollLeft)).toBeGreaterThan(initialScroll);
    await expectArrowKeysAtBoundaries(page);

    if (width === 390) {
      await expectMusicNamesWhole(page, nav);
      await page.goto('/all/catalogue?browse=medium-category');
      const label = page.getByRole('button', { name: 'A Medium Category', exact: true }).locator('span').last();
      await expect(label).toBeVisible();
      expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      await nav.evaluate((element) => {
        for (const button of element.querySelectorAll('button')) {
          button.style.fontFamily = 'monospace';
          button.style.letterSpacing = '0.5px';
        }
      });
      expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      await expectBreadcrumbsInView(nav, ['Assets', 'A Medium Category']);
      await page.setViewportSize({ width: 900, height: 844 });
      await page.goto(`/all/catalogue?${trail.map(({ id }) => `browse=${id}`).join('&')}`);
      await expect(packCrumb).toBeVisible();
      await expectBreadcrumbsInView(nav, ['Assets', 'Visual', 'Low Poly', 'SIDEKICK Goblin Fighters', 'Characters']);
      await page.goto(`/all/catalogue?${longTrail.map(({ id }) => `browse=${id}`).join('&')}`);
      await expect(nav.getByRole('button', { name: longCurrent, exact: true })).toBeVisible();
      for (const containerWidth of ['649.5px', '320px']) {
        await page.locator('.glass-asset-browser').evaluate((element, size) => {
          (element as HTMLElement).style.width = size;
        }, containerWidth);
        await expectBreadcrumbsInView(nav, ['Assets', 'Low Poly', 'SIDEKICK Goblin Fighters', longCurrent]);
      }
    }
  });
}

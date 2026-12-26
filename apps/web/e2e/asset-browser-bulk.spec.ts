import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

type Asset = { id: string; title: string; kind: string; pack: { id: string; title: string }; path: string[] };
const make = (path: string[], title: string, count: number, kind = 'sprite'): Asset[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `${title.toLowerCase()}-${index + 1}`,
    title: `${title} ${index + 1}`,
    kind,
    pack: { id: title.toLowerCase(), title: `${title} pack` },
    path,
  }));
// The first category goes on past the 48 assets that one page holds.
const library = [
  ...make(['visual', 'pixel', 'heroes'], 'Knight', 60),
  ...make(['visual', 'pixel', 'trees'], 'Tree', 9),
  ...make(['visual', 'lowpoly', 'rocks'], 'Rock', 5),
  // More than one selection can list, so it is selected and rated as one thing.
  ...make(['visual', 'hd', 'crowd'], 'Peasant', 620),
  ...make(['audio', 'music', 'chiptune', 'chip'], 'Chip', 3, 'music'),
  ...make(['audio', 'music', 'chiptune', 'beats'], 'Beats', 2, 'music'),
];
const tally = (keys: string[]) => {
  const counts: Record<string, number> = {};
  for (const key of keys) counts[key] = (counts[key] ?? 0) + 1;
  return counts;
};
const picture = (id: string) => {
  const hue = [...id].reduce((sum, letter) => sum * 7 + letter.charCodeAt(0), 0) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue} 40% 26%)"/><circle cx="32" cy="30" r="16" fill="hsl(${hue} 60% 62%)"/></svg>`;
};
const tile = ({ id, title, kind, pack }: Asset) => ({
  ...{ id, title, kind, pack },
  license: 'CC0-1.0',
  rights: { uses: ['in-game'], attribution: null },
  previews: { thumb: `/api/catalog/media/${id}.svg` },
  usedIn: [],
});

/** A game that keeps ratings, and a catalogue that answers like the server. */
async function install(page: Page) {
  const saved: { path: string; ids: string[] }[] = [];
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const method = route.request().method();
    if (pathname.endsWith('/games/game'))
      return route.fulfill({ json: { id: 'game', title: 'Goblin Cellar', slug: 'cellar', canEdit: true } });
    if (pathname.includes('/assets/allowlist') && method === 'POST') {
      saved.push({ path: pathname, ids: (route.request().postDataJSON() as { ids: string[] }).ids });
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname.endsWith('/assets/allowlist')) return route.fulfill({ json: { assets: [], dislikes: [] } });
    return route.fallback();
  });
  await page.route('**/api/catalog/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/packs')) return route.fulfill({ json: { packs: [] } });
    if (pathname.endsWith('.svg'))
      return route.fulfill({ contentType: 'image/svg+xml', body: picture(pathname.split('/').at(-1)!) });
    if (!pathname.endsWith('/browser')) return route.fulfill({ json: [] });
    const body = route.request().postDataJSON() as {
      path: string[];
      packs?: string[];
      allowed?: { ids: string[] };
      limit?: number;
      cursor?: string;
      results?: boolean;
      facetsOnly?: boolean;
    };
    const { path } = body;
    const matches = library.filter(
      (asset) =>
        path.every((id, index) => asset.path[index] === id) &&
        (body.packs?.includes(asset.pack.id) ?? true) &&
        (body.allowed?.ids.includes(asset.id) ?? true),
    );
    const children = tally(matches.flatMap((asset) => asset.path[path.length] ?? []));
    const categories =
      body.results || body.facetsOnly
        ? []
        : Object.entries(children).map(([id, count]) => ({
            id,
            label: id,
            count,
            packs: 1,
            samples: matches
              .filter((asset) => asset.path[path.length] === id)
              .slice(0, 4)
              .map(tile),
          }));
    const start = Number(body.cursor ?? 0);
    const end = start + (body.limit ?? 48);
    const listed = !body.facetsOnly && !categories.length;
    return route.fulfill({
      json: {
        generation: 'one',
        trail: path.map((id) => ({ id, label: id })),
        categories,
        packs: body.limit || body.cursor ? {} : tally(matches.map(({ pack }) => pack.id)),
        assets: listed ? matches.slice(start, end).map(tile) : [],
        nextCursor: listed && end < matches.length ? String(end) : null,
      },
    });
  });
  return saved;
}

const open = async (page: Page, category: Locator) => {
  await category.click();
  await expect(category).toHaveCount(0);
};
/** Whether a tap up to 22 px from the middle of a control still lands on it. */
const isEasyToHit = (control: Locator) =>
  control.evaluate((button) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    const [left, top] = [x + width / 2, y + height / 2];
    const reach = 21;
    return [
      [-reach, 0],
      [reach, 0],
      [0, -reach],
      [0, reach],
    ].every(([dx, dy]) => button.contains(document.elementFromPoint(left + dx!, top + dy!)));
  });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`rates a whole category, one asset and one of a subcategory together at ${viewport.width} px`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'this test sets each viewport');
    await page.setViewportSize(viewport);
    const saved = await install(page);
    const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}-${viewport.width}.png`) });
    await page.goto('/all/catalogue?game=game&browse=', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'All assets' }).click();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const box = (name: string) => page.getByRole('checkbox', { name, exact: true });
    const crumb = (name: string) =>
      page.getByRole('navigation', { name: 'Breadcrumbs' }).getByRole('button', { name, exact: true }).click();
    const bar = page.getByRole('group', { name: 'Asset selection' });

    await shot('top');
    await open(page, button('Visual, 694 assets'));
    await open(page, button('Pixel, 69 assets'));
    await expect(button('Heroes, 60 assets')).toBeVisible();
    await shot('category');
    // In normal mode the corner reviews a category, and nothing looks like a checkbox.
    await expect(page.getByRole('checkbox', { name: /^Select/ })).toHaveCount(0);
    await button('Review Heroes').click();
    await expect(page.getByRole('dialog', { name: 'Heroes' }).getByRole('button', { name: 'Thumbs up' })).toBeVisible();
    await page.keyboard.press('Escape');

    const several = button('Select several');
    expect(await isEasyToHit(several)).toBe(true);
    expect(await isEasyToHit(button('Review Heroes'))).toBe(true);
    await several.click();
    await expect(several).toHaveAttribute('aria-pressed', 'true');
    expect(await isEasyToHit(box('Select all of Heroes'))).toBe(true);
    await box('Select all of Heroes').click();
    await expect(bar).toContainText('60');
    await expect(box('Select all of Heroes')).toBeChecked();
    await expect(box('Select all of Trees')).not.toBeChecked();

    await open(page, button('Trees, 9 assets'));
    await box('Select Tree 4').click();
    await expect(bar).toContainText('61');
    await shot('assets-bulk');
    await crumb('Pixel');
    await expect(box('Select all of Trees')).toBeChecked({ indeterminate: true });
    await shot('category-bulk');
    await crumb('Visual');
    await expect(box('Select all of Pixel')).toBeChecked({ indeterminate: true });
    await open(page, button('Lowpoly, 5 assets'));
    await open(page, button('Rocks, 5 assets'));
    await box('Select Rock 2').click();
    await expect(bar).toContainText('62');

    // A category of 620 joins them, with the one asset that was already checked in it.
    await crumb('Visual');
    await open(page, button('HD, 620 assets'));
    await open(page, button('Crowd, 620 assets'));
    await box('Select Peasant 3').click();
    await expect(bar).toContainText('63');
    await crumb('HD');
    await expect(box('Select all of Crowd')).toBeChecked({ indeterminate: true });
    await box('Select all of Crowd').click();
    await expect(bar).toContainText('682');
    await expect(box('Select all of Crowd')).toBeChecked();
    await shot('large-bulk');
    await open(page, button('Crowd, 620 assets'));
    await expect(box('Select Peasant 48')).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /^Select Peasant/, checked: false })).toHaveCount(0);

    // Everything in the category is checked, on the page that was never opened too.
    await crumb('Visual');
    await open(page, button('Pixel, 69 assets'));
    await open(page, button('Heroes, 60 assets'));
    await expect(box('Select Knight 48')).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /^Select Knight/, checked: false })).toHaveCount(0);

    await bar.getByRole('button', { name: 'Thumbs down on the selection' }).click();
    await bar.getByRole('button', { name: 'Apply to the selection' }).click();
    await expect(bar).toHaveCount(0);

    await several.click();
    await crumb('Assets');
    await open(page, button('Audio, 5 assets'));
    await open(page, button('Music, 5 assets'));
    await shot('audio');
    await open(page, button('Chiptune, 5 assets'));
    await shot('albums');
    await several.click();
    await box('Select all of Chip pack').click();
    await shot('albums-bulk');
    await bar.getByRole('button', { name: 'Clear the selection' }).click();

    await page.getByRole('button', { name: 'Send 63 reviews to the agent' }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]!.path).toContain('/assets/allowlist/dislikes');
    const knights = Array.from({ length: 60 }, (_, index) => `knight-${index + 1}`);
    expect([...saved[0]!.ids].sort()).toEqual([...knights, 'tree-4', 'rock-2'].sort());
    // The game has no rating for a whole category, so that one goes to its agent, once.
    const crowd = page.locator('.ogm-glass-asset-chip').filter({ hasText: 'Crowd' });
    await expect(crowd).toHaveCount(1);
  });

  test(`stacks what opens inside the gaps, at ${viewport.width} px`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'this test sets each viewport');
    await page.setViewportSize(viewport);
    await install(page);
    await page.goto('/all/catalogue?browse=visual&browse=pixel', { waitUntil: 'domcontentloaded' });
    const border = (name: string) =>
      page
        .getByRole('button', { name, exact: true })
        .locator('.catalogue-image')
        .evaluate((image) => {
          const { borderTopColor, boxShadow } = getComputedStyle(image);
          // How far each hard edge reaches past the top: its offset and its spread.
          const reach = [...boxShadow.matchAll(/ 0px (-?[\d.]+)px 0px (-?[\d.]+)px/g)].map(
            ([, y, spread]) => Number(spread) - Number(y),
          );
          return { borderTopColor, reach: Math.max(0, ...reach) };
        });
    const heroes = await border('Heroes, 60 assets');
    const gap = await page
      .locator('.asset-browser-grid')
      .evaluate((grid) => Number.parseFloat(getComputedStyle(grid).columnGap));
    expect(heroes.reach).toBeGreaterThan(4);
    expect(heroes.reach).toBeLessThan(gap);
    await page.getByRole('button', { name: 'Trees, 9 assets' }).click();
    await expect(page.getByRole('button', { name: 'Review Tree 1', exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`assets-${viewport.width}.png`) });
    const tree = await border('Review Tree 1');
    expect(tree.reach).toBe(0);
    expect(tree.borderTopColor).not.toBe(heroes.borderTopColor);
  });
}

import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';

const assets = Array.from({ length: 24 }, (_, index) => ({
  id: `test/tree-${index}`,
  title: `Tree ${index}`,
  kind: 'sprite',
  pack: { id: 'forest', title: 'Forest' },
  license: 'CC0',
  rights: { uses: ['in-game'] },
  previews: {},
}));
const categories = assets.map(({ id, title }) => ({ id, label: title, count: 1, packs: 1, samples: [] }));

test.use({ serviceWorkers: 'block' });

// One blur a card left phone WebKit unable to finish a frame on 24 packs, so no tap ever landed (#3496).
for (const [name, listing] of [
  ['packs', { assets: [], categories }],
  ['assets', { assets, categories: [] }],
] as const) {
  test(`draws no live blur on the cards of a long list of ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
    await installAuthRoutes(page, { signedIn: true });
    await page.route('**/api/catalog/packs', (route) => route.fulfill({ json: { packs: [] } }));
    await page.route('**/api/catalog/style-families', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/catalog/browser', (route) =>
      route.fulfill({ json: { ...listing, trail: [], packs: {}, nextCursor: null } }),
    );
    await page.goto('/all/catalogue?browse=visual&browse=pixel', { waitUntil: 'domcontentloaded' });

    const cards = page.locator('.asset-browser-card-wrap');
    await expect(cards).toHaveCount(24);
    await expect(cards.getByRole('button', { name: /^Review / })).toHaveCount(24);
    const firstFour = await cards.evaluateAll((wraps) =>
      wraps.slice(0, 4).map((wrap) => {
        const { x, y, right } = wrap.getBoundingClientRect();
        return { x, y, right };
      }),
    );
    expect(firstFour[0]!.y).toBe(firstFour[1]!.y);
    expect(firstFour[0]!.y).toBe(firstFour[2]!.y);
    expect(firstFour[0]!.right).toBeLessThan(firstFour[1]!.x);
    expect(firstFour[1]!.right).toBeLessThan(firstFour[2]!.x);
    expect(firstFour[2]!.right).toBeLessThanOrEqual(390);
    expect(firstFour[3]!.y).toBeGreaterThan(firstFour[0]!.y);
    const blurred = await cards.evaluateAll((wraps) =>
      wraps
        .flatMap((wrap) => [...wrap.querySelectorAll('*')])
        .filter((element) => getComputedStyle(element).backdropFilter !== 'none')
        .map((element) => element.className),
    );
    expect(blurred).toEqual([]);
  });
}

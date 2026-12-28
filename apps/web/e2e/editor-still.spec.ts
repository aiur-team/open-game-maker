import { expect, test, type Page } from '@playwright/test';

import { boardAsset, openShell } from './support/editor-shell';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

/** The practice game with the art a real one has: a thumbnail and, unless a test leaves it out, a logo in its sizes. */
const withArt = (logo: boolean) => async (page: Page) => {
  const picture = (type: string, path: string) => ({ contentType: `image/${type}`, body: boardAsset(path) });
  await page.route('**/still/thumbnail.jpg', (route) => route.fulfill(picture('jpeg', 'assets/ev2/gc-desktop.jpg')));
  await page.route('**/still/logo.webp', (route) => route.fulfill(picture('webp', 'previews/goblin-cellar-logo.webp')));
  const game = { id: 'game', ownerId: 'u1', title: 'Goblin Cellar', canEdit: true, visibility: 'private' };
  const [logoUrl, coverUrl] = ['/still/logo.webp', '/still/thumbnail.jpg'];
  const sources = { avif: [], webp: [{ path: logoUrl, width: 1672 }], png: [] };
  const art = { coverUrl, ...(logo ? { logoUrl, logoImage: { width: 1672, height: 941, sources } } : {}) };
  await page.route('**/api/v1/games/game', (route) => route.fulfill({ json: { ...game, ...art } }));
};

/** The game stops by itself in the open editor, or never starts because it refuses the saved design. */
async function openFailedGame(page: Page, how: 'crashed' | 'apply_failed', logo = true) {
  if (how === 'apply_failed') await page.addInitScript(() => Object.assign(window, { __fixtureRefuses: () => true }));
  await openShell(page, 'Goblin Cellar', { routes: withArt(logo) });
  if (how === 'crashed')
    await gameFrame(page)!.evaluate(() => {
      const game = (window as unknown as { __fixture: { send(type: string, payload: object): void } }).__fixture;
      game.send('error', { code: 'crashed', message: 'crashed' });
    });
  await expect.poll(() => bridgeState(page)).toBe(`error (${how})`);
  return page.locator('.screen-error');
}

type Box = { x: number; y: number; width: number; height: number };
const apart = (a: Box, b: Box) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

/* Kevin 2026-12-22 (#3834): "use logo + thumbnail bg blurred, never just a title text". */
for (const [name, width, height] of [
  ['a phone', 390, 844],
  ['a small phone', 375, 600],
  ['a phone held sideways', 844, 390],
  ['a small phone held sideways', 667, 375],
  ['a computer', 1440, 900],
] as const) {
  test(`shows a game that stopped as its logo over its blurred thumbnail on ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const failure = await openFailedGame(page, 'crashed');
    const logo = failure.locator('.game-loading-logo');
    await expect(logo).toBeVisible();
    await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

    /* The thumbnail fills the page behind everything, blurred. */
    const cover = failure.locator('.game-loading-cover');
    await expect(cover).toHaveCSS('filter', /blur/u);
    const picture = (await cover.locator('img').boundingBox())!;
    expect(picture.x).toBeLessThanOrEqual(0);
    expect(picture.y).toBeLessThanOrEqual(0);
    expect(picture.x + picture.width).toBeGreaterThanOrEqual(width);
    expect(picture.y + picture.height).toBeGreaterThanOrEqual(height);

    /* The logo, what happened and the button stand under each other, and nothing of the editor covers them. */
    const again = failure.getByRole('button', { name: 'Try again' });
    const words = failure.getByText('The game could not load.', { exact: true });
    const boxes = await Promise.all([logo, words, again].map(async (part) => (await part.boundingBox())!));
    const [top, below] = [boxes[0]!, boxes[2]!];
    expect(top.height).toBeGreaterThan(40);
    const gaps = [boxes[1]!.y - top.y - top.height, below.y - boxes[1]!.y - boxes[1]!.height];
    for (const gap of gaps) expect(gap).toBeCloseTo(16, 0);
    /* Under the navs on an upright phone, in the middle of the page elsewhere. */
    if (width < height) expect(top.y).toBeCloseTo(138, 0);
    else expect((top.y + below.y + below.height) / 2).toBeCloseTo(height / 2, 0);
    for (const part of await page.locator('.ev :is(.ctop .r > *, .tools, .drawer, .rp), .edit-workspace-chat').all()) {
      const over = await part.boundingBox();
      if (!over?.width || !over.height) continue;
      const by = await part.getAttribute('class');
      for (const [index, box] of boxes.entries()) expect(apart(box, over), `${index} is clear of ${by}`).toBe(true);
    }
    await again.click({ trial: true });
  });
}

test('names a game without a logo over its thumbnail, and keeps the name light in a light theme', async ({ page }) => {
  const failure = await openFailedGame(page, 'apply_failed', false);
  await page.evaluate(() => (document.documentElement.dataset.ogmTheme = 'light'));
  const name = failure.getByText('Goblin Cellar', { exact: true });
  await expect(name).toHaveCount(1);
  await expect(name).toHaveCSS('color', 'rgb(242, 234, 214)');
  await expect(name).toHaveCSS('text-shadow', /rgba\(0, 0, 0, 0\.6\)/u);
  await expect(failure.locator('.game-loading-cover img')).toBeVisible();
});

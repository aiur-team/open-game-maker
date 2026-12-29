import { expect, test, type Locator, type Page } from '@playwright/test';

import type { SceneEntry } from '@ogm/contracts';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { card, tool } from './support/editor-arena';
import { openNewScene, openSceneEditor } from './support/scene-editor';

/*
 * Map scenes in Editor v2 (#3020). The app, the scene routes and the messages with the game are the real ones; the game
 * is a small SDK one with its own check and its own pool (fixtures/scene-game.ts).
 */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

/** A cell near the middle of the map, `x` half cells to the right. */
async function tapCell(page: Page, x: number) {
  const canvas = page.locator('canvas[aria-label="Map"]');
  const [scale, left, top] = (await canvas.getAttribute('data-view'))!.split(' ').map(Number) as [
    number,
    number,
    number,
  ];
  const box = (await canvas.boundingBox())!;
  /* A new scene has 16 by 16 cells of 128 by 64, and starts at its top corner. */
  await page.mouse.click(box.x + left + (16 + x) * 64 * scale, box.y + top + 15 * 32 * scale);
}

const savePieces = async (page: Page) => {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
};

/** Puts a card there, saves the scene, and goes back to the list. */
async function place(page: Page, piece: string, x: number) {
  await page.getByRole('button', { name: 'Floors & walls', exact: true }).click();
  await card(page, piece).click();
  await tapCell(page, x);
  await savePieces(page);
  await page.getByRole('button', { name: 'Scenes', exact: true }).click();
}

/** A row's picture, and how many of its pixels show something. */
const drawn = (picture: Locator) =>
  picture.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [img.naturalWidth, img.naturalHeight];
    const context = canvas.getContext('2d')!;
    context.drawImage(img, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return { src: img.src, solid: data.filter((value, index) => index % 4 === 3 && value > 40).length };
  });

test('a creator builds a scene, and only one the game accepts plays', async ({ page }) => {
  const { call, game } = await openSceneEditor(page, ['doorway', 'wall']);
  const pool = page.getByRole('region', { name: 'Dungeon pool' });
  const drafts = page.getByRole('region', { name: 'Draft scenes' });
  const inPool = () => call<{ scenes: SceneEntry[] }>('GET', '/scenes?fields=1').then(({ scenes }) => scenes);

  await pool.getByRole('button', { name: 'New scene' }).click();
  await page.getByRole('textbox', { name: 'Scene name' }).fill('Crypt hall');
  await page.keyboard.press('Enter');
  const row = (list: typeof pool) => list.getByRole('button', { name: /^Crypt hall/u });
  await expect(row(drafts).locator('.ab-tsub')).toHaveText('Draft');
  const tryIt = page.getByRole('button', { name: 'Try it' });

  /* V2SceneNew and V2ScenePool.dc.html: an empty picture, then the scene's own, dimmed under the warning. */
  const picture = page.locator('.ab-track', { hasText: 'Crypt hall' }).locator('.ab-art > img');
  await expect(picture).toHaveCount(0);
  await place(page, 'Wall', -2);
  await expect(row(drafts)).toContainText('Draft: no doorway');
  const first = await drawn(picture);
  expect(first.solid, 'the wall is on it').toBeGreaterThan(100);
  await tryIt.click();
  await expect(page.locator('.ogm-glass-toast')).toHaveText('Crypt hall: no doorway');
  expect(await game()).toMatchObject({ mode: 'edit', pool: [] });

  await place(page, 'Doorway', 2);
  await expect(row(drafts)).toContainText(/Draft$/u);
  await expect.poll(async () => (await drawn(picture)).src, 'the doorway too').not.toBe(first.src);
  await tryIt.click();
  await expect.poll(game).toMatchObject({ mode: 'play', room: 'scene-1', pool: [] });
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect.poll(game).toMatchObject({ mode: 'edit', shown: 'scene-1' });
  await expect(row(drafts)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('canvas[aria-label="Map"]')).toBeVisible();
  expect(await inPool()).toEqual([]);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  /* V2SceneSettings.dc.html: 8px between two rows, and as much above the buttons. */
  const [last, buttons] = [page.locator('.ev .set > .ogm-dev-control').last(), page.locator('.ev .set > .two')];
  const [above, below] = [(await last.boundingBox())!, (await buttons.boundingBox())!];
  expect(below.y - above.y - above.height).toBeCloseTo(8, 0);
  await page.getByRole('button', { name: 'Crypt', exact: true }).click();
  await page.getByRole('slider', { name: 'Floors from' }).press('ArrowLeft');
  await page.getByRole('switch', { name: 'In the pool' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row(pool)).toContainText('Crypt · floors 1–3 · 35%');
  const pooled = { scene: 'scene-1', rev: 3, fields: { type: 'room', theme: 'crypt', floors: [1, 3], chance: 35 } };
  expect(await inPool()).toEqual([expect.objectContaining(pooled)]);

  /* An ordinary run now makes its first floor with it. */
  await page.goto('/g/game?test');
  await expect.poll(game).toMatchObject({ mode: 'play', room: 'scene-1', pool: [pooled] });

  /* Without its doorway the game refuses it again, and it leaves the pool on its own. */
  await page.goto('/g/game?mode=edit&scene=scene-1&test');
  await expect(row(pool)).toBeVisible();
  await page.getByRole('button', { name: 'Floors & walls', exact: true }).click();
  await tool(page, 'Trash').click();
  await tapCell(page, 2);
  await savePieces(page);
  await page.getByRole('button', { name: 'Scenes', exact: true }).click();
  await expect(row(drafts)).toContainText('Draft: no doorway');
  expect(await inPool()).toEqual([]);
});

test('a creator copies, deletes and goes back in time', async ({ page }) => {
  await openSceneEditor(page, ['wall']);
  const drafts = page.getByRole('region', { name: 'Draft scenes' });
  const row = (name: string) => drafts.getByRole('button', { name: new RegExp(`^${name} Draft`, 'u') });
  const button = (name: string) => page.getByRole('button', { name, exact: true });

  await button('New scene').click();
  await page.getByRole('textbox', { name: 'Scene name' }).fill('Crypt hall');
  await page.keyboard.press('Enter');
  await button('Duplicate Crypt hall').click();
  await expect(row('Crypt hall copy')).toHaveAttribute('aria-current', 'true');

  await button('Delete Crypt hall copy draft').click();
  await expect(drafts).toContainText('Crypt hall copyDeleted');
  await expect(row('Crypt hall')).toHaveAttribute('aria-current', 'true');
  await button('Bring Crypt hall copy back').click();
  await expect(row('Crypt hall copy')).toBeVisible();

  await row('Crypt hall copy').click();
  await expect(row('Crypt hall copy')).toHaveAttribute('aria-current', 'true');
  await row('Crypt hall').click();
  await place(page, 'Wall', 0);
  await button('History').click();
  const history = page.getByRole('region', { name: 'Crypt hall' });
  await expect(history).toContainText('Revision 2');
  await button('Go back to revision 1').click();
  await expect(history).toContainText('Revision 3Back to revision 1');
  await page.getByRole('navigation', { name: 'Breadcrumbs' }).getByRole('button', { name: 'Crypt hall' }).click();
  await expect(row('Crypt hall').locator('.ab-tsub')).toHaveText('Draft');

  /* Nothing is on it any more, so it is a plain draft on a page that hasn't opened it as well. */
  await row('Crypt hall copy').click();
  await expect(row('Crypt hall copy')).toHaveAttribute('aria-current', 'true');
  await page.reload();
  await expect(row('Crypt hall').locator('.ab-tsub')).toHaveText('Draft');
});

test('a game that starts over beside an open scene gets it again', async ({ page }) => {
  const { game } = await openSceneEditor(page, ['wall']);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('New scene').click();
  await page.getByRole('textbox', { name: 'Scene name' }).fill('Crypt hall');
  await page.keyboard.press('Enter');
  await expect.poll(game).toMatchObject({ mode: 'edit', shown: 'scene-1' });

  /* The page still knows the scene when it comes back, and asks for it before the new game is in Edit. */
  await button('Menu').click();
  await button('More').click();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\/settings/u);
  await page.goBack();
  await expect.poll(game).toMatchObject({ mode: 'edit', shown: 'scene-1' });
  await expect(page.locator('.ogm-glass-toast')).toHaveCount(0);
});

/* V2SceneNew.dc.html */
test('a new scene shows the cells to build on as dots, on a calm ground without an outline', async ({ page }) => {
  const { cell } = await openNewScene(page, []);
  const [above, middle] = [await cell(7, 7), await cell(8, 8)];
  /* How much of four by four pixels is drawn on. */
  const drawn = (x: number, y: number) =>
    page.locator('canvas[aria-label="Map"]').evaluate(
      (canvas: HTMLCanvasElement, at) => {
        const box = canvas.getBoundingClientRect();
        const ratio = canvas.width / box.width;
        const pixels = (length: number) => Math.round(length * ratio);
        const context = canvas.getContext('2d')!;
        const { data } = context.getImageData(pixels(at.x - box.x - 2), pixels(at.y - box.y - 2), pixels(4), pixels(4));
        return data.filter((value, index) => index % 4 === 3 && value > 0).length / (data.length / 4);
      },
      { x, y },
    );
  expect(await drawn(middle.x, (above.y + middle.y) / 2)).toBeGreaterThan(0.1);
  expect(await drawn(middle.x, middle.y)).toBe(0);
  await expect(page.locator('.map-editor')).toHaveCSS('background-image', /^radial-gradient\(.*rgb\(42, 39, 56\)/u);
});

test("a scene's settings show their whole path beside Search on a phone held sideways", async ({ page }) => {
  await openSceneEditor(page, ['doorway', 'wall']);
  await page.getByRole('region', { name: 'Dungeon pool' }).getByRole('button', { name: 'New scene' }).click();
  await page.getByRole('textbox', { name: 'Scene name' }).fill('Crypt hall');
  await page.keyboard.press('Enter');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const path = page.getByRole('navigation', { name: 'Breadcrumbs' });
  await expect(path).toHaveText('MapCrypt hallSettings');
  expect(await path.evaluate((nav) => nav.scrollWidth - nav.clientWidth)).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Search assets' }).click();
  await expect(page.getByRole('region', { name: 'Search assets' })).toBeVisible();
});

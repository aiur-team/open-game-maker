import { expect, test, type Page } from '@playwright/test';

import type { SceneDoc } from '@ogm/contracts';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { card, cell as levelCell, finger, middle, openArena, type Point } from './support/editor-arena';
import { openSceneEditor } from './support/scene-editor';

/*
 * Cards go from the drawer onto an open map scene and onto the level a game is showing (#3016). The app, the scene
 * routes and the messages with the game are the real ones.
 */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

/** Where a finger points with a card: it holds the card by its middle, 39 pixels under the spot. */
const under = ({ x, y }: Point): Point => ({ x, y: y + 39 });
const ghost = (page: Page) => page.locator('.ev-canvas .gst');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

const model = (name: string) => `t3:dusk-helm/models/${name}`;
const item = (id: string, label: string, asset?: string) => ({ id, label, ...(asset ? { asset } : {}) });
const map = (canvas: 'scene' | 'level') => ({
  ...{ id: 'map', label: 'Map', icon: 'map-folded', canvas },
  subcategories: [
    { id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Dungeon pool' } },
    {
      ...{ id: 'floors', label: 'Floors & walls', kind: 'assets', brush: true },
      /* The game's checkout has a floor and a wall, and no doorway. */
      items: [item('floor', 'Floor', model('floor')), item('doorway', 'Doorway', model('doorway'))],
    },
  ],
});

/** A new scene in the editor with its cards beside it: 16 by 16 cells of 128 by 64 pixels of the map. */
async function openScene(page: Page) {
  const { call } = await openSceneEditor(page, ['floor', 'wall'], { editorCategories: [map('scene')] });
  await button(page, 'New scene').click();
  await page.getByRole('textbox', { name: 'Scene name' }).fill('Crypt hall');
  await page.keyboard.press('Enter');
  const canvas = page.locator('canvas[aria-label="Map"]');
  await expect(canvas).toHaveAttribute('data-view', /./u);
  await button(page, 'Floors & walls').click();
  const editor = page.locator('.map-editor');
  /** Presses a button of the map's own tray, which the drawer covers on a phone. */
  const tray = async (name: string) => {
    await button(page, 'Collapse the panel').click();
    await editor.getByRole('button', { name, exact: true }).click();
    await page.getByRole('button', { name: /^(?:Expand|Show) the panel$/u }).click();
  };
  return {
    /** The middle of a cell on the page. On a phone the map's own buttons lie over its first cells. */
    async cell(x: number, y: number): Promise<Point> {
      const view = (await canvas.getAttribute('data-view'))!.split(' ').map(Number);
      const [scale, left, top] = view as [number, number, number];
      const box = (await canvas.boundingBox())!;
      return { x: box.x + left + (16 + x - y) * 64 * scale, y: box.y + top + (2 + x + y) * 32 * scale };
    },
    tray,
    /** Nothing has changed since the last save. */
    unchanged: () => expect(editor.getByRole('button', { name: 'Saved', exact: true })).toBeVisible(),
    /** Saves the scene, and reads its pieces from the API as [asset, x, y]. */
    async saved() {
      await tray('Save');
      await expect(editor.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
      const { doc } = await call<{ doc: SceneDoc }>('GET', '/editor/scenes/scene-1');
      return Object.values(doc.objects)
        .map(({ asset, pose }) => [asset, pose.x, pose.y])
        .sort();
    },
  };
}

/** The creator's finger, or the mouse. A card needs a long press only under a finger. */
async function creator(page: Page, touch: boolean) {
  const { mouse } = page;
  if (touch) return { ...(await finger(page)), at: under };
  return {
    async down({ x, y }: Point) {
      await mouse.move(x, y);
      await mouse.down();
    },
    move: ({ x, y }: Point) => mouse.move(x, y, { steps: 4 }),
    up: () => mouse.up(),
    at: (point: Point) => point,
  };
}

test('a card is carried onto a cell of the open scene, which keeps it', async ({ page }, { project }) => {
  const { cell, saved, unchanged } = await openScene(page);
  const hand = await creator(page, project.name === 'phone');
  const held = page.locator('.ev .overlay .held');

  await hand.down(await middle(card(page, 'Floor')));
  if (project.name === 'phone') await expect(held).toBeVisible();
  const beside = await cell(0, 0);
  await hand.move(hand.at({ x: beside.x + 100, y: beside.y }));
  await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
  const spot = await cell(3, 2);
  await hand.move(hand.at(spot));
  await expect(ghost(page)).not.toHaveAttribute('data-refused', 'true');
  /* The mark is the cell itself. */
  const mark = ghost(page).locator('> svg').first();
  const [centre, next] = [await middle(mark), await cell(4, 1)];
  expect(Math.abs(centre.x - spot.x)).toBeLessThan(1);
  expect(Math.abs(centre.y - spot.y)).toBeLessThan(1);
  expect(Math.abs((await mark.boundingBox())!.width - (next.x - spot.x))).toBeLessThan(1);
  await hand.up();

  await expect(held).toHaveCount(0);
  await expect(card(page, 'Floor')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('toolbar', { name: 'Selected piece' })).toBeVisible();
  expect(await saved()).toEqual([[model('floor'), 3, 2]]);

  /* The game's checkout has no such model, so the scene could not show it. */
  await card(page, 'Doorway').click();
  const other = await cell(5, 5);
  await hand.down(other);
  await hand.up();
  await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
  await unchanged();
});

test('the brush paints the cells it goes over, as one step', async ({ page }, { project }) => {
  const { cell, saved, tray, unchanged } = await openScene(page);
  const hand = await creator(page, project.name === 'phone');

  await button(page, 'Brush').click();
  await card(page, 'Floor').click();
  const stroke = async (...cells: [number, number][]) => {
    for (const [index, at] of cells.entries()) await (index ? hand.move : hand.down)(await cell(...at));
    await hand.up();
  };
  await stroke([3, 3], [6, 3], [6, 5]);
  await expect(card(page, 'Floor')).toHaveAttribute('aria-pressed', 'true');
  const row = [...[3, 4, 5, 6].map((x) => [model('floor'), x, 3]), [model('floor'), 6, 4], [model('floor'), 6, 5]];
  expect(await saved()).toEqual(row);

  await stroke([4, 5]);
  expect(await saved()).toHaveLength(7);
  for (const left of [6, 0]) {
    await tray('Undo');
    expect(await saved()).toHaveLength(left);
  }

  /* Without the brush a drag over the map pans it, also with a card in hand. */
  await button(page, 'Brush').click();
  const before = await cell(3, 3);
  await stroke([3, 3], [5, 3]);
  expect((await cell(3, 3)).x).toBeGreaterThan(before.x + 10);
  await expect(card(page, 'Floor')).toHaveAttribute('aria-pressed', 'true');
  await unchanged();
});

test('a card on the level becomes a thing in the game’s design', async ({ page }) => {
  const things = {
    ...map('level'),
    subcategories: [
      {
        ...{ id: 'props', label: 'Props', kind: 'assets', brush: true },
        items: [item('crate', 'Crate'), item('boss', 'Boss')],
      },
    ],
  };
  const { transactions } = await openArena(page, {
    editorCategories: [things],
    capabilities: ['live-edit', 'editor.project'],
  });
  const tap = async (name: string, column: number, row: number) => {
    await card(page, name).click();
    const { x, y } = await levelCell(page, column, row);
    await page.mouse.click(x, y);
  };
  /* There is no scene to paint on. */
  await expect(button(page, 'Brush')).toBeDisabled();
  await tap('Crate', 3, 1);
  await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
  await tap('Boss', 3, 4);
  await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
  expect(transactions).toEqual([]);

  await tap('Crate', 3, 4);
  await expect.poll(() => transactions.length).toBe(1);
  const [patch] = transactions[0]!.patches;
  expect(patch).toMatchObject({
    op: 'add',
    value: { prefab: 'crate', origin: 'creator', props: { pose: { position: [3, 0, 4] } } },
  });
  await expect(card(page, 'Crate')).toHaveAttribute('aria-pressed', 'false');
});

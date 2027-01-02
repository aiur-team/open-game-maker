import { expect, test, type Page } from '@playwright/test';
import type { SceneDoc } from '@ogm/contracts';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import {
  arenaGame,
  card,
  cell as levelCell,
  creator,
  middle,
  openArena,
  pointAt,
  type Point,
} from './support/editor-arena';
import { cardsOf, model, openNewScene } from './support/scene-editor';
import { installPad, pressPad } from './support/test-pad';

/*
 * Cards go from the drawer onto an open map scene and onto the level a game is showing (#3016). The app, the scene
 * routes and the messages with the game are the real ones.
 */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

const ghost = (page: Page) => page.locator('.ev-canvas .gst');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('a card is carried onto a cell of the open scene, which keeps it', async ({ page }, { project }) => {
  const { call, cell, saved, unchanged } = await openNewScene(page, ['floor'], {
    editorCategories: cardsOf(['floor', 'doorway']),
  });
  const touch = project.name === 'phone';
  const hand = await creator(page, touch);
  const held = page.locator('.ev .overlay .held');
  const carry = (spot: Point) => hand.move(pointAt(spot, touch, 'map'));

  await hand.down(await middle(card(page, 'Floor')));
  if (touch) await expect(held).toBeVisible();
  /* Nothing goes under the editor's own buttons. */
  await carry(await middle(button(page, 'Layers')));
  await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
  const [spot, next] = [await cell(8, 7), await cell(9, 6)];
  await carry(spot);
  /* The mark is a little inside the cell (V2SceneCrypt), once it has followed the card there: a slow machine still shows a cell on the way. */
  const mark = ghost(page).locator('> svg').first();
  await expect(async () => {
    const centre = await middle(mark);
    expect(Math.abs(centre.x - spot.x)).toBeLessThan(1);
    expect(Math.abs(centre.y - spot.y)).toBeLessThan(1);
    expect(Math.abs((await mark.boundingBox())!.width - (next.x - spot.x) * (7 / 8))).toBeLessThan(1);
  }).toPass({ timeout: 10_000 });
  await expect(ghost(page)).not.toHaveAttribute('data-refused', 'true');
  await hand.up();

  await expect(held).toHaveCount(0);
  await expect(card(page, 'Floor')).toHaveAttribute('aria-pressed', 'false');
  await expect(button(page, 'Rotate')).toBeVisible();

  /* Another device saves the scene, and this page is loaded anew before its creator saved. */
  const { rev, doc } = await call<{ rev: number; doc: SceneDoc }>('GET', '/editor/scenes/scene-1');
  const objects = { other: { asset: model('floor'), layer: 'objects', pose: { x: 1, y: 1 } } };
  await call('POST', '/editor/scenes/scene-1/revisions', { baseRev: rev, doc: { ...doc, objects } });
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect(await saved()).toEqual([
    [model('floor'), 1, 1, 0],
    [model('floor'), 8, 7, 0],
  ]);

  /* The doorway names a model that the game's checkout lacks, so the scene could not show it. */
  await button(page, 'Floors & walls').click();
  await card(page, 'Doorway').click();
  await hand.tap(await cell(7, 8));
  /* A tap carries nothing, so the refusal is the game's own word beside the scene, not the mark under a held card. */
  await expect(page.getByRole('status').filter({ hasText: 'no doorway' })).toBeVisible();
  await unchanged();
});

test('the brush paints the cells it goes over, as one step', async ({ page }, { project }) => {
  /* The map fills the page, whatever shape the game's own picture has. */
  const presentation = { orientation: 'any', minLogical: { w: 240, h: 160 }, fit: 'fixed' };
  const { cell, saved, unchanged } = await openNewScene(page, ['floor'], { presentation });
  await expect(page.locator('.ogm-board.ev')).toHaveAttribute('data-framed');
  expect(await page.locator('canvas[aria-label="Map"]').boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize()! });
  const hand = await creator(page, project.name === 'phone');

  await button(page, 'Brush').click();
  await card(page, 'Floor').click();
  const stroke = async (...cells: [number, number][]) => {
    for (const [index, at] of cells.entries()) await (index ? hand.move : hand.down)(await cell(...at));
    await hand.up();
  };
  await stroke([5, 7], [8, 7], [8, 9]);
  await expect(card(page, 'Floor')).toHaveAttribute('aria-pressed', 'true');
  const floor = (x: number, y: number) => [model('floor'), x, y, 0];
  expect(await saved()).toEqual([floor(5, 7), floor(6, 7), floor(7, 7), floor(8, 7), floor(8, 8), floor(8, 9)]);

  await stroke([6, 9]);
  expect(await saved()).toHaveLength(7);
  for (const left of [6, 0]) {
    await button(page, 'Undo').click();
    expect(await saved()).toHaveLength(left);
  }

  /* Without the brush a drag over the map pans it, also with a card in hand. */
  await button(page, 'Brush').click();
  const before = await cell(5, 7);
  await stroke([5, 7], [7, 7]);
  await expect.poll(async () => (await cell(5, 7)).x).toBeGreaterThan(before.x + 10);
  await expect(card(page, 'Floor')).toHaveAttribute('aria-pressed', 'true');
  await unchanged();
});

test('a card on the level becomes a thing in the game’s design', async ({ page }) => {
  const props = {
    ...{ id: 'props', label: 'Props', kind: 'assets', brush: true },
    items: [
      { id: 'crate', label: 'Crate' },
      { id: 'boss', label: 'Boss' },
    ],
  };
  const { transactions } = await openArena(page, {
    editorCategories: [{ id: 'map', label: 'Map', icon: 'map-folded', canvas: 'level', subcategories: [props] }],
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
  await expect.poll(async () => (await arenaGame(page)).level).toEqual(['crate']);
  expect(transactions).toHaveLength(1);
});

test('a controller draws walls with the brush', async ({ page }, { project }) => {
  test.skip(project.name === 'phone', 'the same on both');
  await installPad(page);
  const { saved } = await openNewScene(page, ['wall']);
  const [A, LEFT] = [0, 14];
  await button(page, 'Brush').focus();
  await pressPad(page, A);
  await expect(button(page, 'Brush')).toHaveAttribute('aria-pressed', 'true');
  await card(page, 'Wall').focus();
  await pressPad(page, A);
  await expect(card(page, 'Wall')).toHaveAttribute('aria-pressed', 'true');
  const surface = page.getByRole('application', { name: 'Place Wall' });
  const onCanvas = () => page.evaluate(() => document.activeElement?.closest('.ev-canvas') != null);
  if (!(await onCanvas())) await surface.focus();
  /* Each press of A paints the cell under the cursor. */
  for (let wall = 0; wall < 3; wall++) {
    if (wall) for (let step = 0; step < 2; step++) await pressPad(page, LEFT);
    await pressPad(page, A);
  }
  expect(await saved()).toHaveLength(3);
});

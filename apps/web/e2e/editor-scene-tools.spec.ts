import { expect, test, type Page } from '@playwright/test';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { card, creator, middle, tool } from './support/editor-arena';
import { model, openNewScene } from './support/scene-editor';

/* The four tools on the pieces of an open map scene (#3016), as #3015 made them for the arena. */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const floor = [model('floor'), 8, 3, 0];
const wall = (x: number, y: number, turned = 0) => [model('wall'), x, y, turned];

/** A scene with a floor and a wall apart from each other, and nothing selected. */
async function placed(page: Page, touch: boolean) {
  const hand = await creator(page, touch);
  const scene = await openNewScene(page, ['floor', 'wall']);
  for (const [name, x] of [
    ['Floor', 8],
    ['Wall', 3],
  ] as const) {
    await card(page, name).click();
    await hand.tap(await scene.cell(x, 3));
    await expect(button(page, 'Rotate')).toBeVisible();
    await hand.tap(await scene.cell(5, 9));
    await expect(button(page, 'Rotate')).toHaveCount(0);
  }
  expect(await scene.saved()).toEqual([floor, wall(3, 3)]);
  return { ...scene, hand };
}

test('Select moves and turns the pieces of a scene, and Undo takes each step back', async ({ page }, { project }) => {
  const { cell, hand, saved } = await placed(page, project.name === 'phone');
  await hand.drag(await cell(3, 3), await cell(4, 6));
  expect(await saved()).toEqual([floor, wall(4, 6)]);
  await button(page, 'Undo').click();
  expect(await saved()).toEqual([floor, wall(3, 3)]);
  await button(page, 'Redo').click();
  expect(await saved()).toEqual([floor, wall(4, 6)]);

  await hand.tap(await cell(4, 6));
  await button(page, 'Rotate').click();
  expect(await saved()).toEqual([floor, wall(4, 6, 270)]);

  /* A box around both, from empty ground, and one drag onto Trash deletes them as one step. */
  const [left, right] = [await cell(4, 6), await cell(8, 3)];
  await hand.drag({ x: left.x - 30, y: left.y + 20 }, { x: right.x + 20, y: right.y - 30 });
  await hand.down(right);
  await hand.move(await middle(tool(page, 'Trash')));
  await expect(tool(page, 'Trash')).toHaveAttribute('aria-pressed', 'true');
  await hand.up();
  expect(await saved()).toEqual([]);
  await button(page, 'Undo').click();
  expect(await saved()).toEqual([floor, wall(4, 6, 270)]);
});

test('Trash, Hand and Edit work on a scene, and a piece goes to the chat', async ({ page }, { project }) => {
  const touch = project.name === 'phone';
  const { cell, hand, saved, unchanged } = await placed(page, touch);
  await tool(page, 'Hand').click();
  const before = await cell(3, 3);
  await hand.drag(before, { x: before.x + 40, y: before.y + 30 });
  const after = await cell(3, 3);
  expect([after.x - before.x, after.y - before.y].map(Math.round)).toEqual([40, 30]);
  await unchanged();

  await tool(page, 'Trash').click();
  await hand.tap(await cell(8, 3));
  expect(await saved()).toEqual([wall(3, 3)]);

  await tool(page, 'Edit').click();
  await hand.tap(await cell(3, 3));
  const opened = touch ? page.getByRole('navigation', { name: 'Breadcrumbs' }) : page.locator('.ev .sect');
  await expect(opened).toContainText('Wall');
  const facing = page.getByRole('group', { name: 'Facing' });
  await expect(facing.getByRole('button', { name: 'E' })).toHaveAttribute('aria-pressed', 'true');
  await facing.getByRole('button', { name: 'W' }).click();
  expect(await saved()).toEqual([wall(3, 3, 180)]);
  await button(page, 'Copy').click();
  expect(await saved()).toHaveLength(2);
  await button(page, 'Delete').click();
  expect(await saved()).toEqual([wall(3, 3, 180)]);

  await hand.tap(await cell(3, 3));
  await page.locator('.ev-canvas .ent').getByRole('button', { name: 'Attach to the chat' }).click();
  await expect(page.locator('#edit-chat').getByRole('button', { name: 'Remove Wall' })).toBeVisible();
});

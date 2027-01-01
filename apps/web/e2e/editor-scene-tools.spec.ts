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
const floor = [model('floor'), 10, 6, 0];
const wall = (x: number, y: number, turned = 0) => [model('wall'), x, y, turned];

/** A scene with a floor and a wall apart from each other, and nothing selected. */
async function placed(page: Page, touch: boolean) {
  const hand = await creator(page, touch);
  const scene = await openNewScene(page, ['floor', 'wall']);
  for (const [name, x, y] of [
    ['Floor', 10, 6],
    ['Wall', 6, 9],
  ] as const) {
    await card(page, name).click();
    await hand.tap(await scene.cell(x, y));
    await expect(button(page, 'Rotate')).toBeVisible();
    await hand.tap(await scene.cell(9, 8));
    await expect(button(page, 'Rotate')).toHaveCount(0);
  }
  expect(await scene.saved()).toEqual([floor, wall(6, 9)]);
  return { ...scene, hand };
}

test('Select moves and turns the pieces of a scene, and Undo takes each step back', async ({ page }, { project }) => {
  const touch = project.name === 'phone';
  const { cell, hand, saved } = await placed(page, touch);
  /* A finger moves only what is selected (#4432). */
  if (touch) await hand.tap(await cell(6, 9));
  await hand.drag(await cell(6, 9), await cell(8, 9));
  expect(await saved()).toEqual([floor, wall(8, 9)]);
  await button(page, 'Undo').click();
  expect(await saved()).toEqual([floor, wall(6, 9)]);
  await button(page, 'Redo').click();
  expect(await saved()).toEqual([floor, wall(8, 9)]);

  /* The handle on the ring goes a quarter of the way round it, clockwise, from where it rests (#5174). */
  await hand.tap(await cell(8, 9));
  const ring = (await page.locator('.ev-canvas .orbit').boundingBox())!;
  const on = (degrees: number) => ({
    x: ring.x + (ring.width / 2) * (1 + Math.cos((degrees * Math.PI) / 180)),
    y: ring.y + (ring.height / 2) * (1 + Math.sin((degrees * Math.PI) / 180)),
  });
  await hand.drag(await middle(button(page, 'Rotate')), on(120));
  expect(await saved()).toEqual([floor, wall(8, 9, 270)]);

  /* The mouse draws a box around both, from empty ground, and one drag onto Trash deletes them as one step. A finger
     draws no box, and drags the one it selected there. */
  const [left, right] = [await cell(8, 9), await cell(10, 6)];
  if (touch) await hand.tap(right);
  else await hand.drag({ x: right.x + 52, y: right.y - 36 }, { x: left.x - 30, y: left.y + 8 });
  await hand.down(right);
  await hand.move(await middle(tool(page, 'Trash')));
  await expect(tool(page, 'Trash')).toHaveAttribute('aria-pressed', 'true');
  await hand.up();
  expect(await saved()).toEqual(touch ? [wall(8, 9, 270)] : []);
  await button(page, 'Undo').click();
  expect(await saved()).toEqual([floor, wall(8, 9, 270)]);
});

test('Trash, Hand and Edit work on a scene, and a piece goes to the chat', async ({ page }, { project }) => {
  const touch = project.name === 'phone';
  const { cell, hand, saved, unchanged } = await placed(page, touch);
  const message = page.locator('.ev-canvas .ent').getByRole('button', { name: 'Attach to the chat' });
  const pan = async (x: number, y: number) => {
    await tool(page, 'Hand').click();
    const before = await cell(6, 9);
    await hand.drag(before, { x: before.x + x, y: before.y + y });
    const after = await cell(6, 9);
    expect([after.x - before.x, after.y - before.y].map(Math.round)).toEqual([x, y].map(Math.round));
  };
  /* A piece's own buttons come to lie under Save, which stays there to press. */
  await hand.tap(await cell(6, 9));
  const [around, save] = [await middle(message), await middle(button(page, 'Saved'))];
  await pan(save.x - around.x, save.y - around.y);
  await unchanged();
  await tool(page, 'Trash').click();
  await hand.tap(await cell(10, 6));
  expect(await saved()).toEqual([wall(6, 9)]);
  await pan(60, 12);

  await tool(page, 'Edit').click();
  await hand.tap(await cell(6, 9));
  const opened = page.getByRole('button', { name: /^Name: / });
  await expect(opened).toContainText('Wall');
  const facing = page.getByRole('group', { name: 'Facing' });
  await expect(facing.getByRole('button', { name: 'E' })).toHaveAttribute('aria-pressed', 'true');
  await facing.getByRole('button', { name: 'W' }).click();
  expect(await saved()).toEqual([wall(6, 9, 180)]);
  await button(page, 'Copy').click();
  expect(await saved()).toHaveLength(2);
  await button(page, 'Delete').click();
  expect(await saved()).toEqual([wall(6, 9, 180)]);

  await hand.tap(await cell(6, 9));
  await message.click();
  await expect(page.locator('#edit-chat').getByRole('button', { name: 'Remove Wall' })).toBeVisible();
});

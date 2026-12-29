import { expect, test, type Page } from '@playwright/test';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { arenaGame, card, cell, choose, creator, mode, openArena } from './support/editor-arena';
import { openNewScene } from './support/scene-editor';

/* Issue 4454: play from a spot of the running level, or of an open map scene (prototypes/ui/editor-properties). */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

const here = (page: Page) => page.getByRole('button', { name: 'Play from here', exact: true });
const toast = (page: Page) => page.locator('.ogm-glass-toast');

test('two taps from Edit play at a spot of the level, and Edit has its view back', async ({ page }, { project }) => {
  const touch = project.name === 'phone';
  const props = { id: 'props', label: 'Props', kind: 'assets', items: [{ id: 'crate', label: 'Crate' }] };
  const level = { id: 'level', label: 'Level', icon: 'map-folded', canvas: 'level', subcategories: [props] };
  await openArena(page, { editorCategories: [level] }, { startsAnywhere: true });
  const hand = await creator(page, touch);

  /* Closer, and moved a little. */
  await choose(page, 'Hand');
  const middle = await cell(page, 3, 5);
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.wheel(0, -80);
  await hand.drag(middle, { x: middle.x + 30, y: middle.y + 14 });
  const view = () => page.locator('.game-frame').evaluate(({ style }) => style.transform);
  const before = await view();
  expect(before).toMatch(/scale\(1\.\d+\)/u);

  await choose(page, 'Edit');
  await here(page).click();
  await hand.tap(await cell(page, 0, 5));
  await expect(toast(page)).toHaveText('Nothing to stand on there');
  await expect(mode(page, 'Edit')).toHaveAttribute('aria-pressed', 'true');
  await hand.tap(await cell(page, 3, 5));
  await expect(mode(page, 'Play')).toHaveAttribute('aria-pressed', 'true');
  expect((await arenaGame(page)).startedAt).toEqual([3, 0, 5]);
  expect(await view()).toBe('');

  await mode(page, 'Edit').click();
  await expect.poll(view).toBe(before);
  await expect(here(page)).toHaveAttribute('aria-pressed', 'false');
});

test('an open scene is tried from the cell that is tapped, and opens as it was', async ({ page }, { project }) => {
  const scene = await openNewScene(page, ['doorway', 'wall']);
  const phone = project.name === 'phone';
  const hand = await creator(page, phone);
  const place = async (name: string, x: number, y: number) => {
    await card(page, name).click();
    await hand.tap(await scene.cell(x, y));
    await expect(page.getByRole('button', { name: 'Rotate' })).toBeVisible();
    await hand.tap(await scene.cell(9, 8));
    await expect(page.getByRole('button', { name: 'Rotate' })).toHaveCount(0);
  };
  await place('Wall', 6, 9);

  await choose(page, 'Edit');
  await here(page).click();
  await hand.tap(await scene.cell(8, 7));
  await expect(toast(page)).toHaveText('no doorway');
  await expect(mode(page, 'Edit')).toHaveAttribute('aria-pressed', 'true');

  await page
    .getByRole('button', { name: /show the tools$/ })
    .click({ timeout: 2_000 })
    .catch(() => undefined);
  await choose(page, 'Select');
  await place('Doorway', 7, 9);
  await choose(page, 'Hand');
  const from = await scene.cell(8, 7);
  await hand.drag(from, { x: from.x + 30, y: from.y + 24 });
  const view = () => page.locator('canvas[aria-label="Map"]').getAttribute('data-view');
  const before = await view();

  await choose(page, 'Edit');
  await here(page).click();
  await hand.tap(await scene.cell(8, 7));
  await expect.poll(scene.game).toMatchObject({ mode: 'play', room: 'scene-1', from: { x: 8, y: 7 } });
  await mode(page, 'Edit').click();
  await expect.poll(scene.game).toMatchObject({ mode: 'edit', shown: 'scene-1' });
  await expect.poll(view).toBe(before);
});

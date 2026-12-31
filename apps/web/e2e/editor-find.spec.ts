import { expect, test, type Page } from '@playwright/test';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { arenaGame, card, cell, choose, creator, openArena } from './support/editor-arena';
import { expectForFinger } from './support/editor-finger';
import { openNewScene } from './support/scene-editor';

/* Issue 4469: with Edit on, the panel lists what is placed (prototypes/ui/editor-find). */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

const list = (page: Page) => page.getByRole('region', { name: 'Placed' });
const row = (page: Page, name: string) => list(page).getByRole('button', { name, exact: true });

test('finds one of several in the arena, and a second press opens its values', async ({ page }, { project }) => {
  await openArena(page);
  const hand = await creator(page, project.name === 'phone');
  for (const x of [2, 4]) {
    await card(page, 'Goblin Brute').click();
    await hand.tap(await cell(page, x, 4));
    await expect(page.locator('.ev-canvas .selring')).toHaveCount(1);
  }
  await choose(page, 'Edit');
  /* Nothing stands here, so nothing is selected. */
  await hand.tap(await cell(page, 0, 2));
  await page.getByRole('textbox', { name: 'Find what is placed' }).fill('brute 1');
  await row(page, 'Goblin Brute 1').click();
  const [first] = (await arenaGame(page)).arena;
  await expect.poll(async () => (await arenaGame(page)).selected).toEqual([first!.id]);
  await expect(page.getByRole('button', { name: /^Name: / })).toHaveCount(0);
  await row(page, 'Goblin Brute 1').click();
  await expect(page.getByRole('button', { name: /^Name: / })).toContainText('Goblin Brute 1');
});

test('brings a piece of an open scene into view', async ({ page }, { project }) => {
  const scene = await openNewScene(page, ['doorway', 'wall']);
  const phone = project.name === 'phone';
  const hand = await creator(page, phone);
  await card(page, 'Wall').click();
  await hand.tap(await scene.cell(8, 7));
  await expect(page.locator('.on-map .ent').first()).toBeVisible();
  /* Nothing stands here, so nothing is selected. */
  await choose(page, 'Select');
  await hand.tap(await scene.cell(6, 9));
  await expect(page.locator('.on-map .ent')).toHaveCount(0);
  await choose(page, 'Hand');
  const from = await scene.cell(8, 7);
  await hand.drag(from, { x: from.x - 30, y: from.y + 420 });
  await choose(page, 'Edit');
  if (phone) await expectForFinger(row(page, 'Wall'));
  const view = () => page.locator('canvas[aria-label="Map"]').getAttribute('data-view');
  const before = await view();
  await row(page, 'Wall').click();
  await expect.poll(view).not.toBe(before);
  await expect(row(page, 'Wall')).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.on-map .ent').first()).toBeInViewport({ ratio: 1 });
  await row(page, 'Wall').click();
  await expect(page.getByRole('button', { name: 'Name: Wall' })).toBeVisible();
});

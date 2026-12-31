import { expect, test, type Page } from '@playwright/test';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { card, openArena } from './support/editor-arena';
import { openNewScene } from './support/scene-editor';

/* #3880: with a card in hand the header has a third button, and the path's last part was cut off on a phone. */

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

/** Goblin Cellar's map chips that have cards of the game's own, by the group they are in, and the first card of each. */
const chips: [group: string | undefined, chip: string, first: string][] = [
  [undefined, 'Floors & walls', 'Floor'],
  ['Set dressing', 'Cave', 'Boulders'],
  ['Set dressing', 'Crypt', 'Gravestone'],
  ['Set dressing', 'Mine', 'Rails'],
  ['Set dressing', 'Decor', 'Torch'],
  [undefined, 'Mechanics', 'Spike trap'],
  [undefined, 'Interactables', 'Crate'],
];

/** How many pixels of where the creator is lie outside the path's row, and the sizes of the header's buttons. */
const header = (page: Page) =>
  page.locator('.ev .ab-navrow').evaluate((row) => {
    const path = row.querySelector('.ab-crumbs')!.getBoundingClientRect();
    const here = row.querySelector('[aria-current="page"]')!.getBoundingClientRect();
    return {
      cut: Math.max(0, Math.round(here.right - path.right), Math.round(path.left - here.left)),
      buttons: [...row.querySelectorAll('.ab-tools button')].map((button) => {
        const { width, height } = button.getBoundingClientRect();
        return [button.getAttribute('aria-label'), Math.round(width), Math.round(height)];
      }),
    };
  });

test('with a card in hand, a phone still shows where the creator is', async ({ page, isMobile }, info) => {
  test.skip(!isMobile, 'the wide panel has room');
  await page.setViewportSize({ width: 390, height: 844 });
  await openNewScene(page, ['floor']);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const trail = page.getByRole('navigation', { name: 'Breadcrumbs' });
  const subcategory = (name: string) =>
    page.getByRole('group', { name: 'Subcategories' }).getByRole('button', { name, exact: true });
  const size = (label: string) => [label, 44, 38];

  for (const [group, chip, first] of chips) {
    /* Back to the category, whose chips name the groups. */
    await trail.getByRole('button', { name: 'Map', exact: true }).click();
    if (group) await subcategory(group).click();
    await subcategory(chip).click();
    await card(page, first).click();
    await expect(button('Attach to the chat')).toBeVisible();
    await expect(trail.locator('[aria-current="page"]')).toHaveText(chip);
    await expect
      .poll(() => header(page), chip)
      .toEqual({ cut: 0, buttons: ['Attach to the chat', 'Search assets', 'Collapse the panel'].map(size) });
    if (chip === 'Crypt') {
      await info.attach('path-with-a-card', { body: await page.screenshot(), contentType: 'image/png' });
    }
    await card(page, first).click();
  }
});

test('the same with a card in hand over the arena', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the wide panel has room');
  await page.setViewportSize({ width: 390, height: 844 });
  await openArena(page);
  const trail = page.getByRole('navigation', { name: 'Breadcrumbs' });
  await card(page, 'Goblin Scout').click();
  await expect(page.getByRole('button', { name: 'Attach to the chat' })).toBeVisible();
  await expect(trail.locator('[aria-current="page"]')).toHaveText('Monsters');
  await expect.poll(async () => (await header(page)).cut).toBe(0);
});

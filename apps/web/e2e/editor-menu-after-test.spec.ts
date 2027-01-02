import { expect, test, type Page } from '@playwright/test';

import { arenaGame, mode, openArena } from './support/editor-arena';

/* Issue 5341: a game that asks for the pause menu as its fight ends does not put it over the editor. */

// It loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

const still = { id: 'test.still', label: 'Enemies still', widget: { kind: 'toggle' }, default: false };
const sword = { id: 'sword', label: 'Sword', thumb: 'media/editor/goblin-scout.png' };
const manifest = {
  editorCategories: [
    {
      ...{ id: 'attacks', label: 'Attacks', icon: 'swords-crossed' },
      subcategories: [{ id: 'attack', label: 'Attack', icon: 'monster', kind: 'test', items: [sword] }],
    },
  ],
  editor: { play: ['test.still'], test: [still] },
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const playing = async (page: Page) => (await arenaGame(page)).playing;

for (const pauses of [0, 3])
  test(`Edit after a test with ${pauses} pauses leaves the menu closed until it is asked for`, async ({ page }) => {
    await openArena(page, manifest, { asksForMenu: true });
    const menu = page.locator('button[aria-controls="studio-menu-panel"]');
    const isOpen = (open: boolean) => expect(menu).toHaveAttribute('aria-expanded', String(open));
    await button(page, 'Test').click();
    await expect.poll(() => playing(page)).toBe(true);
    await menu.click();
    await isOpen(true);
    await page.keyboard.press('Escape');
    await isOpen(false);

    await button(page, 'Play settings').click();
    await button(page, 'Quarter speed').click();
    for (let count = 0; count < pauses; count++) {
      await button(page, 'Pause').click();
      await button(page, 'Go on').click();
    }
    await mode(page, 'Edit').click();
    await expect.poll(() => playing(page)).toBe(false);
    /* The game asked in that moment; the menu would be there well before this. */
    await page.waitForTimeout(1000);
    await isOpen(false);
    await menu.click();
    await isOpen(true);
    await page.keyboard.press('Escape');
    await isOpen(false);

    const { run } = await arenaGame(page);
    await mode(page, 'Play').click();
    await expect.poll(async () => (await arenaGame(page)).run, 'the run goes on').toBeGreaterThan(run + 30);
    await isOpen(false);
  });

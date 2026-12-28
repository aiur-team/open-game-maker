import { expect, test, type Page } from '@playwright/test';

import type { ArenaPlacement } from '@ogm/contracts';

import { arenaGame, card, cell, creator, mode, openArena } from './support/editor-arena';

/* #3717: a fight outlives the page. The server is a list here; services/api/test/editor-saved.test.ts has the real one. */

// It loads the shell and an SDK game twice.
test.describe.configure({ timeout: 180_000 });

type Saved = { id: string; label: string; body: ArenaPlacement[]; createdBy: string; updatedAt: string };

/** The saved fights of the game, as its server keeps them over a reload. */
async function serveFights(page: Page, saved: Saved[]) {
  await page.route('**/api/v1/games/game/editor/saved/fight', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { saved } });
    const fight = route.request().postDataJSON() as Pick<Saved, 'label' | 'body'>;
    saved.unshift({ id: `f${saved.length}`, ...fight, createdBy: 'u1', updatedAt: new Date().toISOString() });
    return route.fulfill({ status: 201, json: saved[0] });
  });
}
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const gear = (page: Page) => button(page, 'Settings').click();

test('a fight saved in the arena is loaded and played after a reload, and one Undo takes it out again', async ({
  page,
  isMobile,
}) => {
  const saved: Saved[] = [];
  await openArena(page);
  /* After the editor's own routes, which answer everything else. */
  await serveFights(page, saved);
  const hand = await creator(page, isMobile);
  await card(page, 'Goblin Scout').click();
  await hand.tap(await cell(page, 2, 3));
  await expect.poll(async () => (await arenaGame(page)).arena?.length).toBe(1);
  await card(page, 'Goblin Scout').click();
  await hand.tap(await cell(page, 4, 3));
  await expect.poll(async () => (await arenaGame(page)).arena?.length).toBe(2);
  const built = (await arenaGame(page)).arena!;

  await gear(page);
  await button(page, 'Save layout').click();
  const name = page.getByRole('textbox', { name: 'Layout name' });
  await name.fill('Two scout');
  for (const key of ['ArrowLeft', 'ArrowRight', 's']) await name.press(key);
  await expect(name, 'the arrows move the caret').toHaveValue('Two scouts');
  await page.keyboard.press('Enter');
  await expect(name).toBeHidden();
  expect(saved).toMatchObject([{ label: 'Two scouts', body: built }]);

  await page.reload();
  /* The game's frame is not there at first. */
  const reloaded = async () => (await arenaGame(page)).arena;
  await expect.poll(() => reloaded().catch(() => undefined)).toEqual([]);
  await gear(page);
  await button(page, 'Load layout').click();
  await button(page, /^Two scouts/u).click();
  await expect.poll(async () => (await arenaGame(page)).arena).toEqual(built);
  await button(page, 'Undo').click();
  await expect.poll(async () => (await arenaGame(page)).arena).toEqual([]);
  await button(page, 'Redo').click();
  await expect.poll(async () => (await arenaGame(page)).arena).toEqual(built);

  await mode(page, 'Play').click();
  await expect.poll(async () => (await arenaGame(page)).arena?.[1]?.position[0]).toBeGreaterThan(4);
  expect((await arenaGame(page)).arena?.map(({ id }) => id)).toEqual(built.map(({ id }) => id));
});

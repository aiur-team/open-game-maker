import { expect, test, type Page } from '@playwright/test';

import { arenaGame, card, cell, creator, middle, mode, openArena } from './support/editor-arena';

/* Issue 4453: the same play again, and the moments of a game, in a running SDK game (prototypes/ui/editor-time). */

// It loads the shell and an SDK game, more than once.
test.describe.configure({ timeout: 180_000 });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const run = async (page: Page) => (await arenaGame(page)).run;
/** Presses it as the creator of this project does: by finger or by mouse. */
const press = async (page: Page, touch: boolean, name: string) => {
  const hand = await creator(page, touch);
  await hand.tap(await middle(button(page, name)));
};

test('Again goes back to where play began, and a moment starts the game there without a save', async ({ page }, {
  project,
}) => {
  const touch = project.name === 'phone';
  const api = await openArena(page, {}, { rewinds: true });
  await expect.poll(() => run(page)).toBeGreaterThanOrEqual(0);
  const began = await run(page);
  await mode(page, 'Play').click();
  await expect.poll(() => run(page)).toBeGreaterThan(began + 150);
  await press(page, touch, 'Play settings');
  await press(page, touch, 'Pause');
  await press(page, touch, 'Again');
  await expect.poll(() => run(page), 'it stands where it began').toBeLessThan(began + 20);
  await press(page, touch, 'Go on');
  await expect.poll(() => run(page)).toBeGreaterThan(began + 20);

  expect((await button(page, 'Go to').boundingBox())!.height, 'one row, as on the board').toBeCloseTo(44, 0);
  await press(page, touch, 'Go to');
  await expect(button(page, 'My game')).toHaveAttribute('aria-current', 'true');
  await press(page, touch, 'Boss floor');
  await expect(page).toHaveURL(/scenario=boss-floor/);
  await expect.poll(async () => (await run(page).catch(() => 0)) > 5_020, { timeout: 60_000 }).toBe(true);
  await expect(mode(page, 'Play')).toHaveAttribute('aria-pressed', 'true');

  /* This one can be played again too, from its own start. */
  if (await button(page, 'Play settings').isVisible()) await press(page, touch, 'Play settings');
  await press(page, touch, 'Pause');
  await press(page, touch, 'Again');
  await expect.poll(() => run(page)).toBeLessThan(5_020);

  await press(page, touch, 'Go to');
  await press(page, touch, 'My game');
  await expect(page).not.toHaveURL(/scenario=/);
  await expect.poll(async () => (await run(page).catch(() => 9_999)) < 2_000, { timeout: 60_000 }).toBe(true);
  expect(api.transactions).toEqual([]);
});

test('Again starts the fight of the arena over, with everything where it was placed', async ({ page }, { project }) => {
  const touch = project.name === 'phone';
  await openArena(page, {}, { rewinds: true });
  const hand = await creator(page, touch);
  await card(page, 'Goblin Scout').click();
  await hand.tap(await cell(page, 2, 4));
  await mode(page, 'Play').click();
  const at = async () => (await arenaGame(page)).arena![0]!.position[0];
  await expect.poll(at).toBeGreaterThan(3);
  await press(page, touch, 'Play settings');
  await press(page, touch, 'Pause');
  await press(page, touch, 'Again');
  await expect.poll(at).toBeLessThan(2.2);
  expect((await arenaGame(page)).playing).toBe(true);

  /* A moment leaves the arena. */
  await press(page, touch, 'Go to');
  await press(page, touch, 'Boss floor');
  await expect.poll(async () => (await run(page).catch(() => 0)) > 5_020, { timeout: 60_000 }).toBe(true);
  expect((await arenaGame(page)).arena).toBeUndefined();
});

import { expect, test } from '@playwright/test';

import type { ArenaPlacement } from '@ogm/contracts';

import { arenaGame, card, cell, choose, creator, middle, mode, openArena } from './support/editor-arena';

/* Issue 4446: a placed thing comes in a wave (prototypes/ui/editor-properties and editor-select-many, "wave"). */

// It loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

test('a thing of the second wave has its number, is saved with the fight, and comes after the first', async ({
  page,
}, testInfo) => {
  const touch = testInfo.project.name === 'phone';
  await openArena(page, { editor: { waves: true } }, { rewinds: true });
  const fights: { body: ArenaPlacement[] }[] = [];
  await page.route('**/api/v1/games/game/editor/saved/fight', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { saved: [] } });
    const fight = route.request().postDataJSON() as { label: string; body: ArenaPlacement[] };
    fights.push(fight);
    const saved = { id: 'f1', ...fight, createdBy: 'u1', updatedAt: '2027-01-02T00:00:00.000Z' };
    return route.fulfill({ status: 201, json: saved });
  });
  const show = async (name: string) =>
    testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
  const hand = await creator(page, touch);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const press = async (name: string) => hand.tap(await middle(button(name)));
  const things = async () => (await arenaGame(page)).arena ?? [];
  const ids = async () => (await things()).map(({ id }) => id);
  for (const [index, column] of [1, 4].entries()) {
    await card(page, 'Goblin Brute').click();
    await hand.tap(await cell(page, column, 4));
    await expect.poll(async () => (await things()).length).toBe(index + 1);
  }
  const [first, second] = await ids();

  const number = page.locator('.ev-canvas .mark');
  await page.locator('[data-editor-tool="edit"]').click();
  await hand.tap(await cell(page, 4, 4));
  await button('Wave more').click();
  await expect(number).toHaveText('2');
  await show('selected');
  await button('Undo').click();
  await expect(number).toHaveCount(0);
  expect((await things()).map(({ wave }) => wave)).toEqual([undefined, undefined]);
  await button('Redo').click();
  await expect(number).toHaveText('2');
  await hand.tap(await cell(page, 1, 4));
  await expect(page.getByRole('spinbutton', { name: 'Wave' })).toHaveValue('1');
  await expect(number, 'it stays when another thing is selected').toHaveText('2');
  await show('other');
  /* On a phone the values have the place of the cards, which come back with another tool. */
  if (await button('Done').isVisible()) await button('Done').click();
  await choose(page, 'Select');

  await button('Settings').click();
  await button('Save layout').click();
  await page.getByRole('textbox', { name: 'Layout name' }).press('Enter');
  await expect.poll(() => fights.map(({ body }) => body.map(({ wave }) => wave))).toEqual([[undefined, 2]]);

  await mode(page, 'Play').click();
  await expect.poll(ids, 'the first wave comes alone').toEqual([first]);
  await expect.poll(ids, 'the second once the first is down').toEqual([second]);
  await press('Play settings');
  await press('Pause');
  await press('Again');
  await expect.poll(ids, 'the fight starts at the first wave again').toEqual([first]);
});

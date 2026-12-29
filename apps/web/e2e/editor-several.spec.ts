import { expect, test } from '@playwright/test';

import { arenaGame, card, cell, creator, middle, openArena } from './support/editor-arena';

/* Issue 4451: Select pressed twice adds each thing that is tapped, in a running SDK game. */

// It loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

test('taps add things one by one, and Delete takes them out as one step', async ({ page }, { project }) => {
  const touch = project.name === 'phone';
  await openArena(page);
  const placed = async () => (await arenaGame(page)).arena.length;
  const hand = await creator(page, touch);
  /* None under the drawer or the panel. */
  const spots = [[1, 4], [3, 4], touch ? [5, 4] : [2, 6]] as const;
  for (const [index, spot] of spots.entries()) {
    await hand.down(await middle(card(page, 'Goblin Brute')));
    if (touch) await expect(page.locator('.ev .overlay .held')).toBeVisible();
    const { x, y } = await cell(page, ...spot);
    await hand.move({ x, y: touch ? y + 39 : y });
    await hand.up();
    await expect.poll(placed).toBe(index + 1);
  }
  const tap = async (index: 0 | 1) => {
    const { x, y } = await cell(page, ...spots[index]);
    await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  };
  const rings = page.locator('.ev-canvas .selring');
  /* The last one is selected, and with Select on, one press is the second. */
  await page.locator('[data-editor-tool="select"]').click();
  await expect(page.getByRole('button', { name: /^Select several/ })).toBeVisible();
  await expect(rings).toHaveCount(1);
  await tap(0);
  await expect(rings).toHaveCount(2);
  await tap(1);
  await expect(rings).toHaveCount(3);
  await tap(1);
  await expect(rings).toHaveCount(2);
  await expect(page.getByText('2 things')).toBeVisible();
  await page.getByRole('button', { name: 'All 3' }).click();
  await expect(rings).toHaveCount(3);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(placed).toBe(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(placed).toBe(3);
});

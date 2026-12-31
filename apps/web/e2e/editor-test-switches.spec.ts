import { expect, test, type Page } from '@playwright/test';

import { arenaGame, card, cell, creator, mode, openArena } from './support/editor-arena';

/* Issue 4437: a person's switches for one test, from the gear to the running game and back to the person's own run. */

// It loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

const toggle = (id: string, label: string) => ({ id, label, widget: { kind: 'toggle' }, default: false });
const editor = {
  test: [toggle('test.safe', "Can't die"), toggle('test.still', 'Enemies still'), toggle('test.unseen', 'Ignore me')],
};
const off = { 'test.safe': false, 'test.still': false, 'test.unseen': false };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const arena = async (page: Page) => (await arenaGame(page)).arena?.map(({ position: [x, , z] }) => [x, z]);

for (const [held, viewport] of [
  ['as the device is held', undefined],
  ['on an iPad held sideways', { width: 1180, height: 820 }],
  ['on a phone held sideways', { width: 844, height: 390 }],
] as const)
  test(`enemies stand still for as many tries as the person wants, ${held}`, async ({ page }, { project }) => {
    if (viewport) await page.setViewportSize(viewport);
    const written: string[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET') written.push(request.postData() ?? '');
    });
    await openArena(page, { editor });
    const hand = await creator(page, project.name === 'phone');
    await card(page, 'Goblin Scout').click();
    await hand.tap(await cell(page, 2, 4));
    await expect.poll(() => arena(page)).toEqual([[2, 4]]);

    await button(page, 'Settings').click();
    const still = page.getByRole('switch', { name: 'Enemies still', exact: true });
    await still.click();
    await expect(still).toHaveAttribute('aria-checked', 'true');
    await expect(button(page, 'Undo'), 'only the placed goblin').toBeEnabled();
    await expect(button(page, 'Revert')).toBeDisabled();
    for (let round = 0; round < 2; round += 1) {
      await mode(page, 'Play').click();
      await expect.poll(async () => (await arenaGame(page)).playing).toBe(true);
      expect((await arenaGame(page)).tests).toEqual({ ...off, 'test.still': true });
      await page.waitForTimeout(1_000);
      expect(await arena(page)).toEqual([[2, 4]]);
      await mode(page, 'Edit').click();
      await expect(still).toHaveAttribute('aria-checked', 'true');
    }
    await still.click();
    await mode(page, 'Play').click();
    await expect.poll(async () => (await arena(page))![0]![0]).toBeGreaterThan(2);
    await mode(page, 'Edit').click();
    await still.click();

    await button(page, 'Clear all').click();
    await expect.poll(() => arena(page)).toEqual([]);
    await expect(button(page, 'Clear all')).toBeDisabled();
    await button(page, 'Undo').click();
    await expect.poll(() => arena(page)).toEqual([[2, 4]]);

    /* The person's own run, after the arena: no switch is on, and it goes on where it was. */
    await button(page, 'Map').click();
    await expect.poll(async () => (await arenaGame(page)).arena).toBeUndefined();
    const { run, tests } = await arenaGame(page);
    expect(tests).toEqual(off);
    await mode(page, 'Play').click();
    await expect.poll(async () => (await arenaGame(page)).run).toBeGreaterThan(run);
    expect(written.filter((body) => body.includes('test.still'))).toEqual([]);
  });

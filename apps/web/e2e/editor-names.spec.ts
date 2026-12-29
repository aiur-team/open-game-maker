import { expect, test } from '@playwright/test';

import { arenaGame, card, cell, creator, middle, openArena } from './support/editor-arena';

/* Issue 4462: a placed thing has a name and tags, and things can be a group, in a running SDK game. */

// It loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

const editor = { tags: [{ id: 'has-key', label: 'Has the key' }] };

for (const [view, size] of [
  ['as the device is held', undefined],
  ['on a phone held sideways', { width: 844, height: 390 }],
] as const)
  test(`names, tags and groups what is placed, ${view}`, async ({ page }, testInfo) => {
    const touch = testInfo.project.name === 'phone';
    if (size) await page.setViewportSize(size);
    await openArena(page, { editor });
    const layout = async () => (await arenaGame(page)).arena;
    const show = async (name: string) =>
      testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
    const hand = await creator(page, touch);
    const upright = touch && !size;
    const spots = [
      [1, 4],
      [3, 4],
      [2, 7],
    ].slice(0, upright ? 2 : 3) as [number, number][];
    for (const [index, spot] of spots.entries()) {
      await hand.down(await middle(card(page, 'Goblin Brute')));
      if (touch) await expect(page.locator('.ev .overlay .held')).toBeVisible();
      const { x, y } = await cell(page, ...spot);
      await hand.move({ x, y: touch ? y + 39 : y });
      await hand.up();
      await expect.poll(async () => (await layout()).length).toBe(index + 1);
    }
    const tap = async (index: number) => {
      const { x, y } = await cell(page, ...spots[index]!);
      await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    };
    const tool = (name: string) => page.locator(`[data-editor-tool="${name}"]`).click();
    const button = (name: string) => page.getByRole('button', { name, exact: true });

    await tool('edit');
    await tap(1);
    await expect(button('Name: Goblin Brute 2')).toBeVisible();
    await show('one');
    await button('Name: Goblin Brute 2').click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Gatekeeper');
    await show('name');
    await button('Save').click();
    await expect(button('Name: Gatekeeper')).toBeVisible();
    await button('Has the key').click();
    await button('New tag').click();
    await page.getByRole('textbox', { name: 'New tag' }).fill('Loot');
    await page.keyboard.press('Enter');
    await expect(button('Loot')).toHaveAttribute('aria-pressed', 'true');
    await show('tags');
    await expect
      .poll(async () => (await layout())[1])
      .toMatchObject({
        thing: { name: 'Gatekeeper', tags: ['has-key', 'Loot'] },
      });
    if (await button('Done').isVisible()) await button('Done').click();

    const rings = page.locator('.ev-canvas .selring');
    await tool('select');
    await tool('select');
    if ((await rings.count()) === 0) await tap(1);
    await tap(0);
    await expect(rings).toHaveCount(2);
    await button('Group').click();
    await show('group');
    await expect(button('Ungroup')).toBeVisible();
    await tool('select');
    await tap(0);
    await expect(rings).toHaveCount(1);
    await expect
      .poll(async () => {
        const [one, two] = await layout();
        const group = (entry: unknown) => (entry as { thing?: { group?: string } }).thing?.group;
        return group(one) !== undefined && group(one) === group(two);
      })
      .toBe(true);
  });

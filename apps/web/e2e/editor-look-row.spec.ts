import { expect, test } from '@playwright/test';

import { arenaGame, card, cell, choose, openArena } from './support/editor-arena';

/* Issue 4484: the colour of a kind of figure, by hand, in a running SDK game. */

test.use({ hasTouch: true, reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');
// It loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

const BLUE = '#2f6bff';
const kinds = ['Scout', 'Brute', 'Chief'].map((label) => ({
  id: label.toLowerCase(),
  label: `Goblin ${label}`,
  group: 'enemy',
}));
const looks = {
  ...{ id: 'look.things', label: 'Colours', scope: 'global', path: '/globals/look.things', default: {} },
  widget: { kind: 'looks', kinds },
};

for (const size of [
  { width: 1440, height: 900 },
  { width: 1180, height: 820 },
  { width: 844, height: 390 },
  { width: 390, height: 844 },
]) {
  test(`all of a kind turn blue and back at ${size.width}x${size.height}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    await openArena(page, { controls: [looks] });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const tints = async () => (await arenaGame(page)).tints;
    const still = async (name: string) =>
      info.attach(`${size.width}-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
    const spots = [2, 3, 4].map((column) => cell(page, column, 4));
    for (const [index, spot] of spots.entries()) {
      await card(page, index === 2 ? 'Goblin Brute' : 'Goblin Scout').click();
      const { x, y } = await spot;
      await page.mouse.click(x, y);
      await expect.poll(async () => (await tints())?.length).toBe(index + 1);
    }
    await page.locator('[data-editor-tool="edit"]').click();
    const first = await spots[0]!;
    await page.mouse.click(first.x, first.y);
    const row = page.getByRole('group', { name: 'Colour', exact: true });
    await expect(button('All 2')).toBeVisible();
    await expect(row, 'this one has no colour of its own').toHaveCount(0);
    await button('All 2').click();
    await row.scrollIntoViewIfNeeded();
    await still('own');
    /* Each takes a finger's 44 pixels, and all of them are in one line. */
    const places = await row
      .getByRole('button')
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ x, y }) => ({ x, y })));
    expect(new Set(places.map(({ y }) => y)).size).toBe(1);
    for (const [index, { x }] of places.slice(1).entries()) expect(x - places[index]!.x).toBeGreaterThanOrEqual(44);

    await row.getByRole('button', { name: 'Blue' }).click();
    await expect.poll(tints).toEqual([BLUE, BLUE, undefined]);
    await expect(button('Reset Colour')).toBeInViewport({ ratio: 1 });
    await still('blue');
    await button('Undo').click();
    await expect.poll(tints).toEqual([undefined, undefined, undefined]);
    await button('Redo').click();
    await expect.poll(tints).toEqual([BLUE, BLUE, undefined]);

    await button('This one').click();
    /* On a phone the values have the place of the cards, which come back with another tool. */
    if (await button('Done').isVisible()) await button('Done').click();
    await choose(page, 'Select');
    await button('Settings').click();
    await button('Reset Goblin Scout').scrollIntoViewIfNeeded();
    await still('gear');
    await button('Reset Goblin Scout').click();
    await expect.poll(tints).toEqual([undefined, undefined, undefined]);
    await expect(page.getByRole('group', { name: 'Goblin Scout' })).toHaveCount(0);
  });
}

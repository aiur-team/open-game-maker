import { expect, test, type Page } from '@playwright/test';

import { arenaGame, card, cell, choose, creator, openArena } from './support/editor-arena';

/* The properties of a placed thing in a real SDK game (#4440): in steps, copied, locked and deleted. */
test.describe.configure({ timeout: 180_000 });

const monsters = {
  editorCategories: [
    {
      ...{ id: 'arena', label: 'Arena', icon: 'swords-crossed', canvas: 'arena' },
      subcategories: [
        {
          ...{ id: 'monsters', label: 'Monsters', icon: 'monster', kind: 'assets', size: [0.5, 2] },
          fields: [{ id: 'health', label: 'Health', kind: 'slider', min: 1, max: 20, default: 6 }],
          items: ['Goblin Brute', 'Goblin Scout'].map((label) => {
            const id = label.toLowerCase().replace(' ', '-');
            return { id, label, thumb: `media/editor/${id}.png` };
          }),
        },
      ],
    },
  ],
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** A controller's arrows are the app's own events. */
const press = (page: Page, key: string) =>
  page.evaluate((key) => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }, key);

test('a placed thing goes in steps, is copied beside itself, and stays when it is locked', async ({ page }, {
  project,
}) => {
  const hand = await creator(page, project.name === 'phone');
  await openArena(page, monsters);
  const layout = async () => (await arenaGame(page)).arena ?? [];
  const spots = async () => (await layout()).map(({ position: [x, , z] }) => [x, z]);
  await card(page, 'Goblin Brute').click();
  await hand.tap(await cell(page, 2, 4));
  await expect.poll(spots).toEqual([[2, 4]]);
  /* On a phone the properties are the Edit tool's, and only Select drags. */
  const isPhone = project.name === 'phone';
  const edit = async (x: number) => {
    if (!isPhone) return;
    await choose(page, 'Edit');
    await hand.tap(await cell(page, x, 4));
  };
  await edit(2);
  await button(page, 'X more').click();
  await expect.poll(spots).toEqual([[3, 4]]);
  await expect(page.getByRole('spinbutton', { name: 'Position X' })).toHaveValue('3');
  await expect(page.getByRole('slider', { name: 'Size' })).toHaveValue('1');

  await button(page, 'Lock').click();
  await expect(button(page, 'Delete')).toBeDisabled();
  await expect(button(page, 'Unlock')).toHaveCSS('box-shadow', /2px inset$/);
  await expect(page.locator('.selring[data-locked]')).toBeVisible();
  await expect(page.locator('.ent .mark')).toBeVisible();
  if (isPhone) {
    await button(page, 'Done').click();
    await choose(page, 'Select');
  }
  await hand.drag(await cell(page, 3, 4), await cell(page, 5, 4));
  await expect(page.locator('.ogm-glass-toast', { hasText: 'Goblin Brute is locked.' })).toBeVisible();
  expect(await spots()).toEqual([[3, 4]]);

  await edit(3);
  if (isPhone) {
    /* Copy is under what V2PlaceEdit draws, so it comes up on the way down to it. */
    await expect(button(page, 'Copy')).not.toBeInViewport();
    await button(page, 'Done').focus();
    for (let row = 0; row < 2; row += 1) await press(page, 'ArrowDown');
    await expect(button(page, 'Copy')).toBeFocused();
    await expect(button(page, 'Copy')).toBeInViewport({ ratio: 1 });
  }
  await button(page, 'Copy').click();
  await expect.poll(async () => (await spots()).length).toBe(2);
  const [first, copy] = await spots();
  expect(copy).not.toEqual(first);
  /* The copy is selected, and is free. */
  await expect(button(page, 'Lock')).toBeVisible();
  await button(page, 'Delete').click();
  await expect.poll(spots).toEqual([[3, 4]]);
});

test('all of a kind get one size and one health, and Undo takes each back at once', async ({ page }, { project }) => {
  const hand = await creator(page, project.name === 'phone');
  await openArena(page, monsters);
  const values = async () =>
    ((await arenaGame(page)).arena ?? []).map(({ thing, data }) => [thing?.size, data?.['health']]);
  for (const [index, column] of [2, 4].entries()) {
    await card(page, 'Goblin Brute').click();
    await hand.tap(await cell(page, column, 4));
    await expect.poll(async () => (await values()).length).toBe(index + 1);
  }
  await choose(page, 'Edit');
  await hand.tap(await cell(page, 2, 4));
  await button(page, 'All 2').click();
  await expect(page.getByRole('spinbutton', { name: 'Position X' })).toHaveCount(0);
  await page.getByRole('slider', { name: 'Size' }).press('End');
  await expect.poll(values).toEqual([
    [2, undefined],
    [2, undefined],
  ]);
  await page.getByRole('slider', { name: 'Health' }).press('End');
  await expect.poll(values).toEqual([
    [2, 20],
    [2, 20],
  ]);
  await button(page, 'Undo').click();
  await button(page, 'Undo').click();
  await expect.poll(values).toEqual([
    [undefined, undefined],
    [undefined, undefined],
  ]);
});

test("the glow of Done reaches the panel's edge, and the last row ends above it", async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'On a computer the properties have no Done.');
  const hand = await creator(page, true);
  await openArena(page, monsters);
  await card(page, 'Goblin Brute').click();
  await hand.tap(await cell(page, 2, 4));
  await choose(page, 'Edit');
  await hand.tap(await cell(page, 2, 4));
  await expect(button(page, 'Done')).toBeVisible();
  const ends = () =>
    page.locator('.drawer > .scr').evaluate((scroll) => {
      const bottom = (element: Element) => element.getBoundingClientRect().bottom;
      const rows = [...scroll.querySelectorAll('.set > *')].map(bottom);
      const drawer = scroll.parentElement!;
      const edge = drawer.getBoundingClientRect().top + drawer.clientTop + drawer.clientHeight;
      return { box: Math.round(edge - bottom(scroll)), last: Math.round(edge - Math.max(...rows)) };
    });
  expect((await ends()).box).toBe(0);
  await page.locator('.drawer > .scr').evaluate((scroll) => scroll.scrollTo(0, scroll.scrollHeight));
  await expect.poll(ends).toEqual({ box: 0, last: 12 });
});

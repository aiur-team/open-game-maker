import { expect, test, type Page } from '@playwright/test';

import { arenaGame, card, cell, choose, creator, middle, mode, openArena } from './support/editor-arena';

/* A game that names it draws the ring under a placed thing's feet itself (#5001). */

test.describe.configure({ timeout: 180_000 });

const own = (page: Page) => page.locator('.ev-canvas .selring');
const handles = (page: Page) => page.locator('.ev-canvas .hdl.move');
const drawn = async (page: Page) => (await arenaGame(page)).rings;

/** The game with a Brute in its arena, which is then selected. */
async function place(page: Page, touch: boolean, drawsRings?: 'yes' | 'no' | 'fails') {
  await openArena(page, {}, { drawsRings });
  const hand = await creator(page, touch);
  await card(page, 'Goblin Brute').click();
  await hand.tap(await cell(page, 3, 4));
  await expect.poll(() => arenaGame(page)).toMatchObject({ arena: [{ position: [3, 0, 4] }] });
  await expect(handles(page)).toHaveCount(1);
  return hand;
}

test('the game draws the ring at the size, line and color of the editor’s own', async ({ page }, { project }) => {
  const touch = project.name === 'phone';
  await place(page, touch);
  const look = await own(page).evaluate((ring) => {
    const { width, height } = ring.getBoundingClientRect();
    const { borderTopColor, borderTopWidth } = getComputedStyle(ring);
    const [red, green, blue] = borderTopColor.match(/\d+/gu)!.map((part) => Number(part).toString(16).padStart(2, '0'));
    return { width, height, line: parseFloat(borderTopWidth), color: `#${red}${green}${blue}` };
  });
  /* As V2PlaceDrop and V2CellarArenaDesktop have it. */
  expect(look.width).toBeCloseTo(touch ? 75.6 : 126, 0);
  expect((await arenaGame(page)).ringLists).toBe(0);

  await page.goto('about:blank');
  await place(page, touch, 'yes');
  await expect(own(page)).toHaveCount(0);
  const [ring] = await drawn(page);
  expect(ring).toMatchObject({ state: 'selected', line: look.line, color: look.color });
  expect(ring!.width).toBeCloseTo(look.width, 1);
  expect(ring!.height).toBeCloseTo(look.height, 1);
  expect(ring!.at).toBeUndefined();
});

for (const answer of ['no', 'fails'] as const)
  test(`the editor shows its ring over a game that ${answer === 'no' ? 'says no' : 'fails at it'}`, async ({ page }, {
    project,
  }) => {
    await place(page, project.name === 'phone', answer);
    await expect.poll(async () => (await arenaGame(page)).ringLists).toBeGreaterThan(1);
    await expect(own(page)).toHaveCount(1);
    await expect.poll(() => drawn(page)).toEqual([]);
  });

test('the ring goes with the hand, is red over a wall, and is at the feet again', async ({ page }, { project }) => {
  const hand = await place(page, project.name === 'phone', 'yes');
  await expect(own(page)).toHaveCount(0);
  await hand.down(await cell(page, 3, 4));
  await hand.move(await cell(page, 4, 4));
  await hand.move(await cell(page, 5, 4));
  await expect.poll(async () => (await drawn(page))[0]?.at?.x).toBeCloseTo(5.5 / 8, 1);
  const [{ color: blue }] = (await drawn(page)) as [{ color: string }];
  await hand.move(await cell(page, 5, 1));
  await expect.poll(() => drawn(page)).toMatchObject([{ state: 'refused' }]);
  expect((await drawn(page))[0]!.color).not.toBe(blue);
  await expect(own(page)).toHaveCount(0);
  await hand.up();
  await expect.poll(() => drawn(page)).toMatchObject([{ state: 'selected', color: blue }]);
  expect((await drawn(page))[0]!.at).toBeUndefined();

  /* The handle still moves it. */
  const from = await middle(handles(page));
  const step = (await cell(page, 5, 4)).x - (await cell(page, 3, 4)).x;
  await hand.drag(from, { x: from.x + step, y: from.y });
  await expect.poll(async () => (await arenaGame(page)).arena?.[0]?.position).toEqual([5, 0, 4]);
  await expect(own(page)).toHaveCount(0);
});

test('keys and a controller use the handles as before', async ({ page }, { project }) => {
  await place(page, project.name === 'phone', 'yes');
  await expect(own(page)).toHaveCount(0);
  /* A controller's arrows are the app's own events. */
  const arrow = (key: string) =>
    project.name === 'phone'
      ? handles(page).evaluate((handle, key) => {
          handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        }, key)
      : page.keyboard.press(key);
  await handles(page).focus();
  await page.keyboard.press('Enter');
  const step = (await cell(page, 4, 4)).x - (await cell(page, 3, 4)).x;
  for (let moved = 0; moved < step; moved += 16) await arrow('ArrowRight');
  await expect.poll(async () => (await drawn(page))[0]?.at?.x).toBeGreaterThan(4 / 8);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await arenaGame(page)).arena?.[0]?.position[0]).toBeGreaterThan(3);
  await expect.poll(async () => (await drawn(page))[0]?.at).toBeUndefined();
  await expect(own(page)).toHaveCount(0);
});

test('two things have a ring each, and the locked one keeps its lock', async ({ page }, { project }) => {
  const touch = project.name === 'phone';
  const hand = await place(page, touch, 'yes');
  await expect(page.locator('.ev-canvas .hdl.msg')).toBeVisible();
  if (touch) {
    await choose(page, 'Edit');
    await hand.tap(await cell(page, 3, 4));
  }
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect.poll(() => drawn(page)).toMatchObject([{ state: 'locked' }]);
  await expect(page.locator('.ent .mark')).toBeVisible();
  await expect(own(page)).toHaveCount(0);
  if (touch) {
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await choose(page, 'Select');
  }
  await card(page, 'Goblin Scout').click();
  /* Not under the drawer, nor under the panel on a computer. */
  await hand.tap(await (touch ? cell(page, 5, 4) : cell(page, 2, 6)));
  await expect.poll(async () => (await arenaGame(page)).arena?.length).toBe(2);
  await page.keyboard.press('Escape');
  await page.locator('[data-editor-tool="select"]').click();
  await expect(page.getByRole('button', { name: /^Select several/ })).toBeVisible();
  await hand.tap(await cell(page, 3, 4));
  await expect.poll(async () => (await drawn(page)).map(({ state }) => state).sort()).toEqual(['locked', 'selected']);
  const colors = (await drawn(page)).map(({ color }) => color);
  expect(new Set(colors).size).toBe(2);
  await expect(own(page)).toHaveCount(0);
});

test('a run has no ring, and Edit has it again', async ({ page }, { project }) => {
  await place(page, project.name === 'phone', 'yes');
  await expect.poll(() => drawn(page)).toHaveLength(1);
  await mode(page, 'Play').click();
  await expect.poll(async () => (await arenaGame(page)).playing).toBe(true);
  expect(await drawn(page)).toEqual([]);
  await mode(page, 'Edit').click();
  await expect(handles(page)).toHaveCount(1);
  await expect.poll(() => drawn(page)).toHaveLength(1);
  await expect(own(page)).toHaveCount(0);
});

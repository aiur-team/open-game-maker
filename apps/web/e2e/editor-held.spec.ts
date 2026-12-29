import { expect, test, type Page } from '@playwright/test';

import { arenaGame, card, cell, creator, middle, mode, openArena, type Point } from './support/editor-arena';

/* A game that declares it draws the held thing gets it while a card is dragged (#3772). */

test.describe.configure({ timeout: 180_000 });

const held = (page: Page) => page.locator('.ev .overlay .held');
const mark = (page: Page) => page.locator('.ev-canvas .gst');

async function lift(page: Page, touch: boolean) {
  await openArena(page, {}, { drawsHeld: true });
  await expect.poll(() => arenaGame(page)).toMatchObject({ arena: [] });
  const hand = await creator(page, touch);
  await hand.down(await middle(card(page, 'Goblin Brute')));
  /* A finger holds the thing 39 pixels under the spot it is for. */
  const over = async (column: number, row: number): Promise<Point> => {
    const { x, y } = await cell(page, column, row);
    return { x, y: touch ? y + 39 : y };
  };
  if (touch) await expect(held(page)).toBeVisible();
  await hand.move(await over(3, 4));
  return { hand, over };
}

const holding = async (page: Page) => (await arenaGame(page)).held;

test('the game draws what is dragged over it, and loses it on the drop', async ({ page }, { project }) => {
  const { hand, over } = await lift(page, project.name === 'phone');
  const spot = { prefab: 'brute', state: 'over', position: [3, 0, 4] };
  await expect.poll(() => holding(page)).toMatchObject(spot);
  await expect(held(page)).toHaveCount(0);
  await expect(mark(page).locator('img, canvas')).toHaveCount(0);
  /* A picture only: nothing is in the arena yet. */
  expect((await arenaGame(page)).arena).toEqual([]);

  /* A wall has no floor, so the editor shows its own picture there, on a red mark. */
  await hand.move(await over(3, 1));
  await expect(mark(page)).toHaveAttribute('data-refused', 'true');
  await expect(held(page)).toBeVisible();
  await hand.move(await over(4, 4));
  await expect.poll(() => holding(page)).toMatchObject({ state: 'over', position: [4, 0, 4] });
  await expect(held(page)).toHaveCount(0);

  await hand.up();
  await expect.poll(() => arenaGame(page)).toMatchObject({ arena: [{ enemy: 'brute', position: [4, 0, 4] }] });
  await expect.poll(async () => (await arenaGame(page)).heldStates.at(-1)).toBe('dropped');
  expect(await holding(page)).toBeUndefined();
});

for (const way of ['Escape', 'a second finger', 'leaving the canvas'] as const) {
  test(`${way} takes the held thing away and places nothing`, async ({ page }, { project }) => {
    const touch = project.name === 'phone';
    test.skip(way === 'a second finger' && !touch, 'a mouse has one pointer');
    const { hand, over } = await lift(page, touch);
    await expect.poll(() => holding(page)).toMatchObject({ state: 'over' });

    if (way === 'Escape') await page.keyboard.press('Escape');
    else if (way === 'leaving the canvas') {
      /* Back over the cards, which lie over the game. */
      const { x, y } = await middle(card(page, 'Goblin Scout'));
      await hand.move({ x, y: touch ? y + 39 : y });
    } else {
      const first = await over(3, 4);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [
          { ...first, id: 0 },
          { ...(await over(5, 4)), id: 1 },
        ],
      });
    }
    await expect.poll(async () => (await arenaGame(page)).heldStates.at(-1)).toBe('cancelled');
    expect(await holding(page)).toBeUndefined();
    expect((await arenaGame(page)).arena).toEqual([]);
    if (way === 'leaving the canvas') await hand.up();
  });
}

const refused = (page: Page) => page.locator('.ev-canvas .selring[data-refused]');
/** The game with a Brute in its arena, taken by the hand. */
async function take(page: Page, touch: boolean, drawsHeld: boolean) {
  await openArena(page, {}, { drawsHeld });
  const hand = await creator(page, touch);
  await card(page, 'Goblin Brute').click();
  await hand.tap(await cell(page, 3, 4));
  await expect.poll(() => arenaGame(page)).toMatchObject({ arena: [{ position: [3, 0, 4] }] });
  await expect(page.locator('.ev-canvas .selring')).toHaveCount(1);
  await hand.down(await cell(page, 3, 4));
  await hand.move(await cell(page, 4, 4));
  await hand.move(await cell(page, 5, 4));
  return hand;
}
const brute = async (page: Page) => (await arenaGame(page)).arena?.[0]?.position;

for (const drawsHeld of [true, false])
  test(`a moved thing has a red ring over a wall, in a game that ${drawsHeld ? 'draws it' : 'cannot draw it'}`, async ({
    page,
  }, { project }) => {
    const hand = await take(page, project.name === 'phone', drawsHeld);
    if (drawsHeld)
      await expect.poll(() => holding(page)).toMatchObject({ prefab: 'brute', state: 'over', position: [5, 0, 4] });
    await expect(refused(page)).toHaveCount(0);
    await hand.move(await cell(page, 5, 1));
    await expect(refused(page)).toHaveCount(1);
    await hand.up();
    await expect(refused(page)).toHaveCount(0);
    await expect.poll(() => holding(page)).toBeUndefined();
    expect(await brute(page)).toEqual([3, 0, 4]);

    await hand.drag(await cell(page, 3, 4), await cell(page, 5, 4));
    await expect.poll(() => brute(page)).toEqual([5, 0, 4]);
    await expect.poll(() => holding(page)).toBeUndefined();
    await expect.poll(async () => (await arenaGame(page)).heldStates.at(-1)).toBe(drawsHeld ? 'dropped' : undefined);
  });

for (const way of ['Escape', 'Play', 'a lost window'] as const)
  test(`${way} leaves no picture of a moved thing in the game`, async ({ page }, { project }) => {
    await take(page, project.name === 'phone', true);
    await expect.poll(() => holding(page)).toMatchObject({ state: 'over' });
    if (way === 'Escape') await page.keyboard.press('Escape');
    else if (way === 'Play') await mode(page, 'Play').evaluate((button: HTMLElement) => button.click());
    else await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect.poll(() => holding(page)).toBeUndefined();
    expect((await arenaGame(page)).heldStates.at(-1)).toBe('cancelled');
    /* The things of this game walk while it plays. */
    if (way !== 'Play') expect(await brute(page)).toEqual([3, 0, 4]);
  });

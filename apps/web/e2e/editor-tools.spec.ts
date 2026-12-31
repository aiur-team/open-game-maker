import { expect, test, type Page } from '@playwright/test';

import { arenaGame, card, cell, choose, creator, middle, openArena, tool, type Point } from './support/editor-arena';

/* The four tools on what is placed in the arena of a real SDK game (#3015): with real touches, and with the mouse. */

// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

const rings = (page: Page) => page.locator('.ev-canvas .selring');
const picture = async (page: Page) => (await page.locator('.game-frame iframe').boundingBox())!;

/** A brute and a scout beside each other in the arena, by their cells; each is told apart by its column. */
async function placed(page: Page, hand: { tap(at: Point): Promise<void> }) {
  await openArena(page);
  const layout = async () => (await arenaGame(page)).arena?.map(({ enemy, position: [x, , z] }) => [enemy, x, z]) ?? [];
  for (const [index, [name, column]] of (
    [
      ['Goblin Brute', 2],
      ['Goblin Scout', 3],
    ] as const
  ).entries()) {
    await card(page, name).click();
    await hand.tap(await cell(page, column, 4));
    await expect.poll(layout).toHaveLength(index + 1);
    /* What was placed is selected, and on desktop its settings then cover the cards. */
    await choose(page, 'Select');
    await hand.tap(await cell(page, 4.6, 4));
    await expect(rings(page)).toHaveCount(0);
  }
  const { arena } = await arenaGame(page);
  const [brute, scout] = arena!.map(({ id }) => id);
  return { layout, brute: brute!, scout: scout!, selected: async () => (await arenaGame(page)).selected };
}

const BOTH = [
  ['brute', 2, 4],
  ['scout', 3, 4],
];

test('Select, Trash and Edit work on what is placed, and Undo takes each change back', async ({ page }, {
  project,
}) => {
  const hand = await creator(page, project.name === 'phone');
  const { layout, brute, scout, selected } = await placed(page, hand);
  const at = (column: number, row = 4) => cell(page, column, row);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  expect(await layout()).toEqual(BOTH);

  await hand.tap(await at(3));
  await expect.poll(selected).toEqual([scout]);
  await expect(rings(page)).toHaveCount(1);
  /* The ring lies around what it marks, though the game ends above the chat bar. */
  const fromScout = async () => {
    const [ring, spot] = [await middle(rings(page)), await at(3)];
    return Math.hypot(ring.x - spot.x, ring.y - spot.y);
  };
  expect(await fromScout()).toBeLessThan(3);
  await hand.drag(await at(3), await at(4));
  await expect.poll(layout).toEqual([BOTH[0], ['scout', 4, 4]]);
  await undo.click();
  await expect.poll(layout).toEqual(BOTH);
  /* The game reports where a thing is a moment after it moved. Until then its ring, and what a tap finds, is there. */
  await expect.poll(fromScout).toBeLessThan(3);

  /* The mouse draws a box around both, from empty ground, and one drag onto Trash deletes them as one step. A finger
     draws no box (#4432), and drags the one it selected there. */
  const mouse = project.name !== 'phone';
  if (mouse) await hand.drag(await at(4.6), await at(1, 2));
  else {
    /* The scout's Move handle lies over the brute until the scout is let go. */
    await hand.tap(await at(4.6));
    await expect(rings(page)).toHaveCount(0);
    await hand.tap(await at(2));
  }
  await expect.poll(selected).toEqual(mouse ? [brute, scout] : [brute]);
  await expect(rings(page)).toHaveCount(mouse ? 2 : 1);
  await hand.down(await at(2));
  await hand.move(await middle(tool(page, 'Trash')));
  await expect(tool(page, 'Trash')).toHaveAttribute('aria-pressed', 'true');
  await hand.up();
  await expect.poll(layout).toEqual(mouse ? [] : [BOTH[1]]);
  await undo.click();
  await expect.poll(layout).toEqual(BOTH);

  await choose(page, 'Trash');
  await hand.tap(await at(2));
  await expect.poll(layout).toEqual([BOTH[1]]);
  await undo.click();
  await expect.poll(layout).toEqual(BOTH);

  await choose(page, 'Edit');
  await hand.tap(await at(2));
  await expect.poll(selected).toEqual([brute]);
  const opened = page.getByRole('button', { name: /^Name: / });
  await expect(opened).toContainText('Goblin Brute');
  expect(await layout()).toEqual(BOTH);
});

test('Hand moves and zooms the picture and nothing in it', async ({ page }, { project }) => {
  const touch = project.name === 'phone';
  const hand = await creator(page, touch);
  const { layout, brute, selected } = await placed(page, hand);
  const [thing, beside] = [await cell(page, 2, 4), await cell(page, 3, 4)];
  const home = await picture(page);

  await choose(page, 'Hand');
  await hand.tap(thing);
  await hand.drag(thing, { x: thing.x + 40, y: thing.y + 30 });
  await expect.poll(() => picture(page)).toEqual({ ...home, x: home.x + 40, y: home.y + 30 });
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    const two = (type: 'touchStart' | 'touchMove' | 'touchEnd', apart?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: apart ? [-apart, apart].map((x, id) => ({ id, x: beside.x + x, y: beside.y })) : [],
      });
    await two('touchStart', 20);
    await two('touchMove', 40);
    await two('touchEnd');
  } else {
    await page.mouse.move(beside.x, beside.y);
    await page.mouse.wheel(0, -280);
  }
  await expect.poll(async () => (await picture(page)).width).toBeGreaterThan(home.width * 1.8);
  expect(await selected()).toEqual([]);
  expect(await layout()).toEqual(BOTH);

  /* The other tools find things where the picture has gone. */
  await choose(page, 'Select');
  await hand.tap(await cell(page, 2, 4));
  await expect.poll(selected).toEqual([brute]);
});

test('Space held is Hand on desktop', async ({ page }, { project }) => {
  test.skip(project.name === 'phone', 'a phone has no Space');
  const hand = await creator(page, false);
  const { brute, layout, selected } = await placed(page, hand);
  const thing = await cell(page, 2, 4);
  await hand.tap(thing);
  await expect.poll(selected).toEqual([brute]);
  const home = await picture(page);
  await page.keyboard.down('Space');
  await expect(tool(page, 'Hand')).toHaveAttribute('aria-pressed', 'true');
  await hand.drag(thing, { x: thing.x + 60, y: thing.y + 30 });
  await page.keyboard.up('Space');
  await expect(tool(page, 'Select')).toHaveAttribute('aria-pressed', 'true');
  expect(await picture(page)).toEqual({ ...home, x: home.x + 60, y: home.y + 30 });
  expect(await layout()).toEqual(BOTH);
  expect(await selected()).toEqual([brute]);
});

test('what is typed in the chat stays in the chat, with a thing selected', async ({ page }, { project }) => {
  test.skip(project.name === 'phone', 'a phone has no keys');
  const hand = await creator(page, false);
  const { brute, layout, selected } = await placed(page, hand);
  await hand.tap(await cell(page, 2, 4));
  await expect.poll(selected).toEqual([brute]);
  const box = page.locator('aiur-composer textarea').filter({ visible: true });
  await box.click();
  await page.keyboard.type('Paint the brute red');
  await page.keyboard.press('Backspace');
  await expect(box).toHaveValue('Paint the brute re');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(box).toHaveValue('Paint the brute red');
  await page.keyboard.press('Home');
  await page.keyboard.press('Delete');
  await expect(box).toHaveValue('aint the brute red');
  await expect(tool(page, 'Select')).toHaveAttribute('aria-pressed', 'true');
  expect(await layout()).toEqual(BOTH);
  expect(await selected()).toEqual([brute]);
});

test('a keyboard and a controller reach all four tools', async ({ page }, { project }) => {
  test.skip(project.name === 'phone', 'the same on both');
  await page.addInitScript(() => {
    const button = () => ({ pressed: false, touched: false, value: 0 });
    const pad = {
      ...{ id: 'Test pad', index: 0, connected: true, mapping: 'standard', timestamp: 0 },
      ...{ axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, button) },
    };
    Object.assign(window, { testPad: pad });
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
  });
  const press = (index: number) =>
    page.evaluate(async (index) => {
      const { buttons } = (window as unknown as { testPad: { buttons: object[] } }).testPad;
      const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      buttons[index] = { pressed: true, touched: true, value: 1 };
      await frames();
      buttons[index] = { pressed: false, touched: false, value: 0 };
      await frames();
    }, index);
  const [A, RB, DOWN] = [0, 5, 13];
  const hand = await creator(page, false);
  await placed(page, hand);
  await hand.tap(await cell(page, 2, 4));
  /* From another tool, so Select is chosen as well. */
  await choose(page, 'Edit');
  await expect(page.locator('.ev .sect')).toContainText('Goblin Brute');

  /* The shoulder button goes from nav to nav, also out of the open properties. */
  await page.getByRole('button', { name: 'Collapse the panel' }).focus();
  const inTools = () => page.evaluate(() => document.activeElement?.closest('[aria-label="Tools"]') != null);
  for (let shoulder = 0; shoulder < 6 && !(await inTools()); shoulder++) await press(RB);
  const names = ['Select', 'Hand', 'Trash', 'Edit'];
  for (const [index, name] of names.entries()) {
    if (index > 0) await press(DOWN);
    await expect(tool(page, name)).toBeFocused();
    await press(A);
    await expect(tool(page, name)).toHaveAttribute('aria-pressed', 'true');
  }

  await tool(page, 'Select').focus();
  for (const [index, name] of names.entries()) {
    if (index > 0) await page.keyboard.press('Tab');
    await expect(tool(page, name)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(tool(page, name)).toHaveAttribute('aria-pressed', 'true');
  }
});

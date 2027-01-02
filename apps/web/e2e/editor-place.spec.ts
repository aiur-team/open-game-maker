import { expect, test, type Locator, type Page } from '@playwright/test';

import { arenaGame, card, cell, finger, middle, mode, openArena, pointAt, type Point } from './support/editor-arena';
import { installPad, pressPad } from './support/test-pad';

/* Cards go from the drawer into the arena of a real SDK game (#3016). */

const under = (spot: Point): Point => pointAt(spot, true);

// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

const ghost = (page: Page) => page.locator('.ev-canvas .gst');

test('a long press carries a monster into the arena, where it plays and is reset', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'a mouse needs no long press');
  await openArena(page);
  await expect.poll(() => arenaGame(page)).toMatchObject({ arena: [], playing: false });

  const hand = await finger(page);
  await hand.down(await middle(card(page, 'Goblin Brute')));
  const held = page.locator('.ev .overlay .held');
  await expect(held).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hand', exact: true })).toBeHidden();
  await hand.move(under(await cell(page, 3, 1)));
  await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
  await hand.move(under(await cell(page, 3, 4)));
  await expect(ghost(page)).not.toHaveAttribute('data-refused', 'true');
  await hand.up();

  const brute = { enemy: 'brute', position: [3, 0, 4], data: { level: 3 } };
  await expect.poll(() => arenaGame(page)).toMatchObject({ arena: [brute] });
  const { id } = (await arenaGame(page)).arena![0]!;
  await expect.poll(async () => (await arenaGame(page)).selected).toEqual([id]);
  await expect(held).toHaveCount(0);
  await expect(card(page, 'Goblin Brute')).toHaveAttribute('aria-pressed', 'false');

  await mode(page, 'Play').tap();
  await expect.poll(async () => (await arenaGame(page)).arena?.[0]?.position[0]).toBeGreaterThan(4);
  await mode(page, 'Edit').tap();
  await expect.poll(() => arenaGame(page)).toMatchObject({ playing: false, arena: [{ ...brute, id }] });
});

test('a held model has nothing behind it, and idles', async ({ page }, { project }) => {
  test.skip(project.name === 'phone', 'the same canvas on both');
  await openArena(page);
  const from = await middle(card(page, 'Goblin Scout'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const spot = await cell(page, 3, 4);
  await page.mouse.move(spot.x, spot.y, { steps: 5 });
  const model = page.locator('.ev .overlay .held canvas');
  await expect(model).toBeVisible();
  /* How much of its canvas the model covers in the course of two seconds, and how solid a corner and its middle are. */
  const drawn = () =>
    model.evaluate(async (canvas: HTMLCanvasElement) => {
      const parts: number[] = [];
      let [corner, middle] = [0, 255];
      for (const end = performance.now() + 2000; performance.now() < end;) {
        const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
        const alpha = data.filter((_, index) => index % 4 === 3);
        parts.push(alpha.filter(Boolean).length / alpha.length);
        corner = Math.max(corner, alpha[0]!);
        middle = Math.min(middle, alpha[(canvas.height >> 1) * canvas.width + (canvas.width >> 1)]!);
        await new Promise(requestAnimationFrame);
      }
      return { most: Math.max(...parts), least: Math.min(...parts), corner, middle };
    });
  await expect.poll(async () => (await drawn()).most).toBeGreaterThan(0.5);
  await expect.poll(async () => (await drawn()).least).toBeLessThan(0.3);
  expect(await drawn()).toMatchObject({ corner: 0, middle: 255 });
  await expect(page.locator('.ev .overlay .held')).toHaveCSS('opacity', '1');
});

test('the game’s own things look like what they were made from, or as the game draws them', async ({ page }, {
  project,
}) => {
  const orc = 't3:game/model/orc';
  const items = [
    { id: 'scout', label: 'Goblin Scout', asset: orc, thumbnail: 'media/editor/goblin-scout.png' },
    { id: 'brute', label: 'Goblin Brute', asset: orc },
    { id: 'chief', label: 'Goblin Chief', asset: 't3:game/model/drawn' },
  ];
  const monsters = { id: 'monsters', label: 'Monsters', icon: 'monster', kind: 'assets', items };
  const arena = { id: 'arena', label: 'Arena', icon: 'swords-crossed', canvas: 'arena', subcategories: [monsters] };
  await openArena(page, { editorCategories: [arena] });
  /* The file it shows, once it has loaded. */
  const shown = (within: Locator) =>
    within.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth && image.src.split('/').at(-1));
  await expect.poll(() => shown(card(page, 'Goblin Scout'))).toBe('goblin-scout.png');
  await expect.poll(() => shown(card(page, 'Goblin Brute'))).toBe('goblin-brute.png');
  await expect(card(page, 'Goblin Chief').locator('.more svg')).toBeVisible();

  /* In hand it is the same picture, with nothing behind it. */
  const from = await middle(card(page, 'Goblin Scout'));
  const spot = await cell(page, 3, 4);
  if (project.name === 'phone') {
    const hand = await finger(page);
    await hand.down(from);
    await expect(page.locator('.ev .overlay .held')).toBeVisible();
    await hand.move(under(spot));
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(spot.x, spot.y, { steps: 5 });
  }
  await expect.poll(() => shown(page.locator('.ev .overlay .held'))).toBe('goblin-scout.png');
});

test('a refused spot places nothing', async ({ page }, { project }) => {
  await openArena(page);
  const layout = async () => (await arenaGame(page)).arena?.map(({ position }) => position);
  const click = async (at: Point) =>
    project.name === 'phone' ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y);
  const [wall, floor] = [await cell(page, 3, 1), await cell(page, 3, 4)];

  await card(page, 'Goblin Scout').click();
  await click(wall);
  await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
  await expect(card(page, 'Goblin Scout')).toHaveAttribute('aria-pressed', 'true');
  expect(await layout()).toEqual([]);
  await click(floor);
  await expect.poll(layout).toEqual([[3, 0, 4]]);

  /* On desktop the placed thing's settings open under the cards and cover them. */
  if (project.name !== 'phone') await page.getByRole('button', { name: 'Close properties' }).click();
  /* That cell is taken now, and a card let go over a refused spot is not in hand any more. */
  const from = await middle(card(page, 'Goblin Scout'));
  if (project.name === 'phone') {
    const hand = await finger(page);
    await hand.down(from);
    await expect(page.locator('.ev .overlay .held')).toBeVisible();
    await hand.move(under(floor));
    await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
    await hand.up();
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(floor.x, floor.y, { steps: 5 });
    await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
    await page.mouse.up();
  }
  await expect(ghost(page)).toHaveCount(0);
  await expect(card(page, 'Goblin Scout')).toHaveAttribute('aria-pressed', 'false');
  expect(await layout()).toEqual([[3, 0, 4]]);
});

test('three monsters placed one after another are exactly who fights', async ({ page }, { project }) => {
  await openArena(page);
  await expect.poll(() => arenaGame(page)).toMatchObject({ arena: [], playing: false });
  const phone = project.name === 'phone';
  const names = ['Scout', 'Brute', 'Chief'];
  for (const [index, name] of names.entries()) {
    const { x, y } = await cell(page, index + 2, 4);
    await page.locator('.ev .tiles').getByRole('button', { name }).click();
    await (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await expect.poll(async () => (await arenaGame(page)).arena).toHaveLength(index + 1);
    /* On desktop the placed thing's settings open under the cards and cover them. */
    if (!phone) await page.getByRole('button', { name: 'Close properties' }).click();
  }
  await mode(page, 'Play').click();
  await expect.poll(async () => (await arenaGame(page)).playing).toBe(true);
  expect((await arenaGame(page)).arena?.map(({ enemy }) => enemy)).toEqual(['scout', 'brute', 'chief']);
});

test('an asset outside the game’s scope never has a card, and one the build lacks says so', async ({ page }) => {
  await openArena(page);
  await expect(card(page, 'Orc')).toBeVisible();
  await expect(card(page, 'Dragon')).toHaveCount(0);

  await card(page, 'Ogre').click();
  const { x, y } = await cell(page, 3, 4);
  await page.mouse.click(x, y);
  await expect(page.locator('.ogm-glass-toast')).toHaveText('This build has no model for it.');
  expect(await arenaGame(page)).toMatchObject({ arena: [], selected: [] });

  await page.getByRole('button', { name: 'Search assets' }).click();
  await page.keyboard.type('dragon');
  await expect(page.getByText('No assets found.')).toBeVisible();
  await expect(card(page, 'Dragon')).toHaveCount(0);
});

test('the button beside a placed thing takes it to the chat', async ({ page }) => {
  await openArena(page);
  await card(page, 'Goblin Brute').click();
  const spot = await cell(page, 3, 4);
  await page.mouse.click(spot.x, spot.y);
  const attach = page.locator('.ev-canvas .ent').getByRole('button', { name: 'Attach to the chat' });
  await expect(attach).toBeVisible();
  const at = await middle(attach);
  for (const beside of [at.x - spot.x, spot.y - at.y]) {
    expect(beside).toBeGreaterThan(40);
    expect(beside).toBeLessThan(130);
  }
  await attach.click();
  await expect(page.locator('#edit-chat').getByRole('button', { name: 'Remove Goblin Brute' })).toBeVisible();
});

test('Play goes on with the creator’s own run when nothing is in the arena', async ({ page }) => {
  await openArena(page);
  await expect.poll(() => arenaGame(page)).toMatchObject({ arena: [] });
  await mode(page, 'Play').click();
  await expect.poll(async () => (await arenaGame(page)).run).toBeGreaterThan(60);
  await mode(page, 'Edit').click();
  await expect.poll(() => arenaGame(page)).toMatchObject({ arena: [], playing: false });

  const run = async () => {
    const { arena, run } = await arenaGame(page);
    return arena ? undefined : run;
  };
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect.poll(run).toBeGreaterThan(60);
  const before = (await run())!;
  await page.getByRole('button', { name: 'Arena', exact: true }).click();
  await expect.poll(() => arenaGame(page)).toMatchObject({ arena: [] });
  await mode(page, 'Play').click();
  await expect.poll(run).toBeGreaterThan(before);
  expect(await run()).toBeLessThan(before + 600);
});

test('a controller places, moves, resets and leaves the arena', async ({ page }, { project }) => {
  test.skip(project.name === 'phone', 'the same on both');
  await installPad(page);
  /* The shoulder buttons, Back and Start send no key that `pressPad` could wait for. */
  const hold = (pressed: boolean, ...indexes: number[]) =>
    page.evaluate(
      async ({ indexes, pressed }) => {
        const { buttons } = (window as unknown as { ogmTestPad: { buttons: object[] } }).ogmTestPad;
        for (const index of indexes) buttons[index] = { pressed, touched: pressed, value: Number(pressed) };
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      },
      { indexes, pressed },
    );
  const tap = async (index: number) => {
    await hold(true, index);
    await hold(false, index);
  };
  const [A, LB, RB, BACK, START, DOWN, RIGHT] = [0, 4, 5, 8, 9, 13, 15];
  await openArena(page);
  const onCanvas = () => page.evaluate(() => document.activeElement?.closest('.ev-canvas') != null);
  const where = async () => (await arenaGame(page)).arena?.map(({ position }) => position);

  await card(page, 'Orc').focus();
  await pressPad(page, A);
  await expect(card(page, 'Orc')).toHaveAttribute('aria-pressed', 'true');
  const surface = page.getByRole('application', { name: 'Place Orc' });
  await surface.focus();
  for (let step = 0; step < 3; step++) await pressPad(page, DOWN);
  await pressPad(page, A);
  await expect.poll(where).toHaveLength(1);
  const [placed] = (await where())!;

  /* A standing monster is moved by its handle. */
  const move = page.getByRole('button', { name: 'Move', exact: true });
  await move.focus();
  await pressPad(page, A);
  await expect(move).toHaveAttribute('aria-pressed', 'true');
  for (let step = 0; step < 10; step++) await pressPad(page, RIGHT);
  await pressPad(page, A);
  await expect.poll(async () => (await where())?.[0]?.[0]).toBeGreaterThan(placed![0]);
  const [moved] = (await where())!;

  /* The fight moves it on; Back and Start put it back where it was moved to. */
  await mode(page, 'Play').focus();
  await pressPad(page, A);
  await expect.poll(async () => (await arenaGame(page)).playing).toBe(true);
  await expect.poll(async () => (await where())?.[0]).not.toEqual(moved);
  await hold(true, BACK, START);
  await expect.poll(() => arenaGame(page)).toMatchObject({ playing: false });
  await hold(false, BACK, START);
  await expect.poll(where).toEqual([moved]);

  /* The shoulder buttons leave the scene and come back. */
  await mode(page, 'Edit').focus();
  await pressPad(page, A);
  await card(page, 'Orc').focus();
  await pressPad(page, A);
  await surface.focus();
  expect(await onCanvas()).toBe(true);
  await tap(RB);
  await expect.poll(onCanvas).toBe(false);
  await tap(LB);
  await expect.poll(onCanvas).toBe(true);
});

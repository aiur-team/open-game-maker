import { expect, test, type Locator, type Page } from '@playwright/test';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { arenaGame, card, cell, choose, finger, middle, openArena, type Point } from './support/editor-arena';
import { openNewScene } from './support/scene-editor';

/* Two real fingers move the view in every tool, and a finger moves only what is selected (#4432). */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);
// eslint-disable-next-line no-empty-pattern
test.beforeEach(({}, { project }) => test.skip(project.name !== 'phone', 'a mouse has one pointer'));

const TOOLS = ['Select', 'Hand', 'Trash', 'Edit'] as const;
const right = ({ x, y }: Point, by: number) => ({ x: x + by, y });

async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...at: [number, Point][]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at.map(([id, point]) => ({ id, ...point })) });
  return send;
}

/**
 * The first finger drags, the second comes and they spread, the second lifts and the first goes on. Where the page
 * finds the two is up to the caller.
 */
async function pinchAndLift(page: Page, first: Point, second: Point, zoomed: () => Promise<void>) {
  const send = await fingers(page);
  const moved = right(first, 30);
  await send('touchStart', [0, first]);
  await send('touchMove', [0, moved]);
  await send('touchStart', [0, moved], [1, second]);
  await send('touchMove', [0, right(first, -30)], [1, right(second, 60)]);
  await zoomed();
  /* Lifts the second one alone. */
  await send('touchEnd', [1, right(second, 60)]);
  await send('touchMove', [0, right(first, 20)]);
  await send('touchMove', [0, right(first, 50)]);
  await send('touchEnd');
}

const picture = async (page: Page) => (await page.locator('.game-frame iframe').boundingBox())!;

/** The picture as it was before anything moved it: Hand brings it back by the keyboard. */
async function home(page: Page, width: number) {
  await choose(page, 'Hand');
  const surface = page.getByRole('application', { name: 'Hand on the canvas' });
  for (let step = 0; step < 8; step += 1) await surface.press('-');
  await expect.poll(async () => (await picture(page)).width).toBe(width);
}

/** A brute in the arena, selected by nothing. */
async function brute(page: Page) {
  await openArena(page);
  const hand = await finger(page);
  const tap = async (at: Point) => {
    await hand.down(at);
    await hand.up();
  };
  const drag = async (from: Point, to: Point) => {
    await hand.down(from);
    await hand.move(to);
    await hand.up();
  };
  const layout = async () => (await arenaGame(page)).arena?.map(({ position: [x, , z] }) => [x, z]) ?? [];
  await card(page, 'Goblin Brute').click();
  await tap(await cell(page, 3, 4));
  await expect.poll(layout).toEqual([[3, 4]]);
  await choose(page, 'Select');
  await tap(await cell(page, 5, 4));
  await expect(page.locator('.ev-canvas .selring')).toHaveCount(0);
  /* In its box, which stands on its ring, and clear of the chat button above it. */
  const spot = await cell(page, 3, 4);
  return { tap, drag, layout, thing: { x: spot.x, y: spot.y - 12 } };
}

test('in the arena a finger takes a near thing, and two fingers move the view in every tool', async ({ page }) => {
  const { tap, drag, layout, thing } = await brute(page);
  const start = await picture(page);
  await drag(right(thing, 60), right(thing, 100));
  await expect.poll(async () => (await picture(page)).x).toBeCloseTo(start.x + 40, 0);
  expect(await layout()).toEqual([[3, 4]]);
  await home(page, start.width);

  await choose(page, 'Select');
  const cellWidth = start.width / 8;
  await drag(right(thing, 30), right(thing, 30 + cellWidth));
  await expect.poll(layout).toEqual([[4, 4]]);
  await expect(page.locator('.ev-canvas .selring')).toHaveCount(1);

  const moved = right(thing, cellWidth);
  for (const name of TOOLS) {
    await home(page, start.width);
    await choose(page, 'Select');
    await tap(moved);
    await choose(page, name);
    let at = start.x;
    /* The first finger is on the selected thing, which it would move by itself. */
    await pinchAndLift(page, moved, right(moved, 70), async () => {
      await expect.poll(async () => (await picture(page)).width).toBeGreaterThan(start.width * 1.2);
      at = (await picture(page)).x;
    });
    /* The finger that stays moves the view. */
    await expect.poll(async () => (await picture(page)).x).not.toBeCloseTo(at, 0);
    expect(await layout()).toEqual([[4, 4]]);
  }
});

test('one finger on a handle and one beside it move nothing', async ({ page }) => {
  const { tap, layout, thing } = await brute(page);
  await tap(thing);
  const move = await middle(page.getByRole('button', { name: 'Move', exact: true }));
  const beside = right(thing, 110);
  const send = await fingers(page);
  for (const handle of [0, 1]) {
    const [first, second] = handle === 0 ? [move, beside] : [beside, move];
    const at: [number, Point][] = [
      [0, right(first, 60)],
      [1, right(second, 40)],
    ];
    await send('touchStart', [0, first]);
    /* The handle is dragged before the other finger comes, and lifts while that one is still down. */
    if (handle === 0) await send('touchMove', [0, right(first, 60)]);
    await send('touchStart', [0, handle === 0 ? right(first, 60) : first], [1, second]);
    await send('touchMove', ...at);
    await send('touchEnd', at[handle]!);
    await send('touchEnd');
    /* The game answers after its next frames. */
    await page.waitForTimeout(500);
    expect(await layout()).toEqual([[3, 4]]);
    await expect(page.getByRole('button', { name: 'Move', exact: true })).toBeVisible();
  }
});

test('two fingers move a level’s view in every tool', async ({ page }) => {
  const controls = [{ id: 'mix', label: 'Mix', kind: 'assets', items: [{ id: 'brute', label: 'Goblin Brute' }] }];
  const level = { id: 'level', label: 'Level', icon: 'bricks', canvas: 'level', subcategories: controls };
  await openArena(page, { editorCategories: [level] });
  const start = await picture(page);
  const at = await cell(page, 3, 4);
  for (const name of TOOLS) {
    await home(page, start.width);
    await choose(page, name);
    await pinchAndLift(page, at, right(at, 70), () =>
      expect.poll(async () => (await picture(page)).width).toBeGreaterThan(start.width * 1.2),
    );
  }
});

test('two fingers move a map in every tool, and one looks around over its floor', async ({ page }) => {
  const scene = await openNewScene(page, ['floor']);
  const hand = await finger(page);
  const tap = async (at: Point) => {
    await hand.down(at);
    await hand.up();
  };
  await card(page, 'Floor').click();
  await tap(await scene.cell(8, 8));
  await tap(await scene.cell(9, 9));
  await scene.saved();
  const canvas = page.locator('canvas[aria-label="Map"]');
  const view = async () => (await canvas.getAttribute('data-view'))!.split(' ').map(Number);
  /* A tap far from it selects nothing. */
  await choose(page, 'Select');
  await tap(await scene.cell(11, 11));
  await expect(page.getByRole('button', { name: 'Rotate' })).toHaveCount(0);
  const before = await view();
  const floor = await scene.cell(8, 8);
  await hand.down(floor);
  await hand.move(right(floor, 40));
  await hand.up();
  await expect.poll(async () => (await view())[1]).toBeCloseTo(before[1]! + 40, 0);
  await scene.unchanged();

  const start = await scene.cell(8, 8);
  for (const name of TOOLS) {
    await choose(page, 'Select');
    const at = await scene.cell(8, 8);
    await tap(at);
    await choose(page, name);
    const [scale] = await view();
    let x = 0;
    /* Over the open values of a selected piece. */
    const above = { ...at, y: at.y - 16 };
    await pinchAndLift(page, above, right(above, 70), async () => {
      await expect.poll(async () => (await view())[0]).toBeGreaterThan(scale!);
      x = (await view())[1]!;
    });
    await expect.poll(async () => (await view())[1]).not.toBeCloseTo(x, 0);
    await scene.unchanged();
    /* Back to a scale at which the next pinch can zoom in. */
    const [zoomed] = await view();
    await pinchIn(page, await clear(canvas));
    await expect.poll(async () => (await view())[0]).toBeLessThan(zoomed!);
    await panBack(page, canvas, () => scene.cell(8, 8), start);
  }
});

/** Where both fingers of `pinchIn` land on the map: the cell moves with each pinch, off the screen or below a control. */
const clear = (canvas: Locator): Promise<Point> =>
  canvas.evaluate((map) => {
    const { left, top, width, height } = map.getBoundingClientRect();
    const x = left + width / 2;
    for (let y = top + height / 4; y < top + height; y += 20)
      if ([-80, 80].every((by) => document.elementFromPoint(x + by, y) === map)) return { x, y };
    throw new Error('nowhere is the map clear for two fingers');
  });

/** Each pinch leaves the cell further away: two fingers bring it back, or the next tool's would miss the map. */
async function panBack(page: Page, canvas: Locator, cellNow: () => Promise<Point>, to: Point) {
  const send = await fingers(page);
  const step = (by: number) => Math.max(-60, Math.min(60, by));
  await expect(async () => {
    const now = await cellNow();
    const [x, y] = [step(to.x - now.x), step(to.y - now.y)];
    if (Math.hypot(x, y) < 2) return;
    const at = await clear(canvas);
    const by = (dx: number): Point => ({ x: at.x + dx + x, y: at.y + y });
    await send('touchStart', [0, right(at, -80)], [1, right(at, 80)]);
    await send('touchMove', [0, by(-80)], [1, by(80)]);
    await send('touchEnd');
    throw new Error('the cell is not back yet');
  }).toPass({ intervals: [100] });
}

async function pinchIn(page: Page, at: Point) {
  const send = await fingers(page);
  await send('touchStart', [0, right(at, -80)], [1, right(at, 80)]);
  await send('touchMove', [0, right(at, -40)], [1, right(at, 40)]);
  await send('touchEnd');
}

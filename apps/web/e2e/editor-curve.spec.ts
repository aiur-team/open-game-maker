import { expect, test, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

const declare = (id: string, label: string, widget: object, value: unknown, more: object = {}) => ({
  ...{ id, label, scope: 'global', path: `/globals/${id}`, widget, default: value, applies: 'restart' },
  ...more,
});
/** An adventure: how many wait on each of nine floors. */
const adventure = [
  declare(
    'run.goblins',
    'Goblins',
    { kind: 'curve', min: 1, max: 14, step: 1, shape: 'rising', length: 9, axis: 'Floor' },
    [2, 4, 5, 6, 7, 8, 9, 10, 11],
  ),
];
const levels = { kind: 'slider', min: 1, max: 15, step: 1 };
/** A puzzle game: how long a block falls on each level, as many as there are levels. */
const puzzle = [
  declare(
    'blocks.fall',
    'Fall time',
    { kind: 'curve', min: 1, max: 60, step: 1, shape: 'falling', length: { control: 'blocks.levels' }, axis: 'Level' },
    [48, 43, 38, 33, 28, 24, 20, 17, 14, 11, 9, 7, 6, 5, 4],
  ),
  declare('blocks.levels', 'Levels', levels, 15),
  declare('blocks.start', 'Start level', levels, 1, { below: { control: 'blocks.levels' } }),
];
type Command = { op: string; control: string; value?: unknown };

/** The settings of a game with these in front, and what is saved meanwhile. */
async function open(page: Page, controls: { id: string }[]) {
  const saved: Command[][] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/transactions'))
      saved.push((request.postDataJSON() as { commands: Command[] }).commands);
  });
  await openShell(page, 'Goblin Cellar', {
    manifest: {
      controls,
      editorCategories: [
        {
          ...{ id: 'run', label: 'Run', icon: 'dice' },
          subcategories: [{ id: 'values', label: 'Values', kind: 'controls', controls: controls.map(({ id }) => id) }],
        },
      ],
    },
  });
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await expect(plot(page)).toBeVisible();
  return saved;
}
const plot = (page: Page) => page.locator('.ogm-curve-plot');
const slider = (page: Page, name: string) => page.getByRole('slider', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** Where a point of the curve is. */
async function point(page: Page, at: number, of: number) {
  const box = (await plot(page).boundingBox())!;
  return { x: box.x + 10 + ((box.width - 20) / of) * (at + 0.5), y: box.y + box.height / 2 };
}
/** How often the running game was told of a change. Each time its level starts over. The saved design comes once more, without one. */
const applied = (page: Page) =>
  gameFrame(page)!.evaluate(
    () =>
      (window as unknown as { __fixture: { applies: { patches: unknown[] }[] } }).__fixture.applies.filter(
        ({ patches }) => patches.length,
      ).length,
  );
/** A controller's D-pad, as the app sends it. */
const press = (page: Page, key: string) =>
  page.evaluate(
    (name) =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
      ),
    key,
  );

test('a drag on the curve is one change for the game and for Undo', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  const saved = await open(page, adventure);
  const before = await applied(page);
  const { x, y } = await point(page, 3, 9);
  await page.mouse.click(x, y);
  await expect(slider(page, 'Goblins, Floor 4')).toHaveValue('6');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 27, { steps: 6 });
  await expect(slider(page, 'Goblins, Floor 4')).toHaveValue('10');
  expect(saved).toEqual([]);
  expect(await applied(page)).toBe(before);
  await page.mouse.up();
  await expect
    .poll(() => saved)
    .toEqual([[{ op: 'set', control: 'run.goblins', targets: 'global', value: [2, 4, 5, 10, 10, 10, 10, 10, 11] }]]);
  await expect.poll(() => applied(page)).toBe(before + 1);
  await button(page, 'Undo').click();
  await expect(slider(page, 'Goblins, Floor 4')).toHaveValue('6');
});

test('a setting brings its curve and the limit under it along, and Undo brings all back', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  const saved = await open(page, puzzle);
  await slider(page, 'Start level').fill('12');
  await expect.poll(() => saved.length).toBe(1);
  await slider(page, 'Levels').fill('10');
  await expect.poll(() => saved.length).toBe(2);
  expect(saved[1]).toEqual([
    { op: 'set', control: 'blocks.levels', targets: 'global', value: 10 },
    { op: 'set', control: 'blocks.start', targets: 'global', value: 10 },
    { op: 'set', control: 'blocks.fall', targets: 'global', value: [48, 43, 38, 33, 28, 24, 20, 17, 14, 11] },
  ]);
  await expect(plot(page).locator('text').last()).toHaveText('10');
  await button(page, 'Undo').click();
  await expect(slider(page, 'Levels')).toHaveValue('15');
  await expect(slider(page, 'Start level')).toHaveValue('12');
  await expect(plot(page).locator('text').last()).toHaveText('15');
});

test('a controller goes from point to point and on to the next setting', async ({ page }) => {
  await open(page, puzzle);
  await slider(page, 'Fall time, Level 1').focus();
  await press(page, 'ArrowDown');
  await expect(button(page, 'Next Level')).toBeFocused();
  await page.keyboard.press('Enter');
  await press(page, 'ArrowLeft');
  await expect(slider(page, 'Fall time, Level 2')).toBeFocused();
  await press(page, 'ArrowRight');
  await expect(slider(page, 'Fall time, Level 2')).toHaveValue('44');
  await press(page, 'ArrowDown');
  await press(page, 'ArrowDown');
  await expect(slider(page, 'Levels')).toBeFocused();
});

test.describe('by finger', () => {
  test.use({ hasTouch: true });
  for (const { width, height } of [
    { width: 1180, height: 820 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ])
    test(`each of 15 points is picked at the first try at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const saved = await open(page, puzzle);
      for (const at of [6, 0, 14, 7]) {
        const { x, y } = await point(page, at, 15);
        await page.touchscreen.tap(x, y);
        await expect(slider(page, `Fall time, Level ${at + 1}`)).toBeVisible();
      }
      /* The plot and the exact way are in sight together. */
      await expect(plot(page)).toBeInViewport({ ratio: 1 });
      await expect(slider(page, 'Fall time, Level 8')).toBeInViewport({ ratio: 1 });
      expect(saved).toEqual([]);
    });
});

import { expect, test, type Page } from '@playwright/test';

import type { Looks } from '@ogm/contracts/looks';

const BLUE: Looks = { 'group:enemy': { tint: '#2f6bff' } };
const green = [0x68, 0xa0, 0x40];
/* The recolour of the goblin green, worked out by hand. Multiplying gives #134340, a dark teal. */
const blue = [0x3c, 0x76, 0xec];

async function open(page: Page, engine: string) {
  await page.goto(`/looks/?engine=${engine}`);
  await page.waitForFunction(() => window.__host?.ready && document.querySelector('iframe')!.contentWindow!.__looks);
}
async function setLooks(page: Page, looks: Looks) {
  const answers = await page.evaluate((value) => {
    const before = window.__host.answers.length;
    window.__host.design({ 'look.things': value }, [{ op: 'add', path: ['globals', 'look.things'], value }]);
    return before;
  }, looks);
  await page.waitForFunction((count) => window.__host.answers.length > count, answers);
  /* Phaser draws on the next frame. */
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
const game = <T>(page: Page, run: string, ...args: unknown[]) =>
  page.evaluate(
    ([name, values]) => {
      const looks = document.querySelector('iframe')!.contentWindow!.__looks as unknown as Record<string, unknown>;
      const value = looks[name as string];
      return typeof value === 'function' ? (value as (...all: unknown[]) => unknown)(...(values as unknown[])) : value;
    },
    [run, args] as const,
  ) as Promise<T>;
async function near(page: Page, figure: string, expected: number[], within = 4) {
  await expect
    .poll(async () => {
      const pixel = await game<number[]>(page, 'pixel', figure);
      return Math.max(...pixel.map((channel, at) => Math.abs(channel - expected[at]!)));
    }, figure)
    .toBeLessThanOrEqual(within);
}

for (const engine of ['three', 'phaser']) {
  test(`${engine}: a saved colour recolours a group at once and comes off again`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await open(page, engine);
    await near(page, 'scout', green);

    await setLooks(page, BLUE);
    /* The game's schema refuses every global, and a colour must not restart a run: it hears nothing. */
    expect(await page.evaluate(() => window.__host.answers.at(-1))).toMatchObject({ t: 'design.applied' });
    expect(await game(page, 'applied')).toBe(0);
    await near(page, 'scout', blue);
    /* It shares its model with the scout. */
    await near(page, 'hero', green);
    await game(page, 'spawn');
    await near(page, 'late', blue);

    await game(page, 'flash', true);
    await near(page, 'struck', [255, 255, 255]);
    await game(page, 'flash', false);
    await near(page, 'struck', engine === 'three' ? [0, 0, 0] : blue);

    await setLooks(page, { ...BLUE, 'kind:scout': { tint: '#ff0000' } });
    expect((await game<number[]>(page, 'pixel', 'scout'))[0]).toBeGreaterThan(200);

    await setLooks(page, {});
    expect(await game(page, 'pixel', 'scout')).toEqual(green);
    expect(errors).toEqual([]);
  });
}

test('three: vertex colours and sprites are recoloured, a shader of the game is left alone', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (message) => message.text().startsWith('bindLook') && warnings.push(message.text()));
  await open(page, 'three');
  /* Effects the game patched into its materials stay its own, before and after a colour. */
  await near(page, 'red patch', [255, 0, 0]);
  await near(page, 'white patch', [255, 255, 255]);
  await setLooks(page, BLUE);
  await near(page, 'vertices', blue);
  await near(page, 'sprite', blue);
  await near(page, 'pooled', blue);
  await near(page, 'copied', blue);
  expect(await game(page, 'pixel', 'shader')).toEqual([0, 255, 0]);
  expect(warnings).toHaveLength(1);
});

test('phaser: an animation and a soft edge keep the colour, and old copies are dropped', async ({ page }) => {
  await open(page, 'phaser');
  await setLooks(page, BLUE);
  await near(page, 'walking', blue);
  /* Half see-through over black: a dark rim here would draw an outline around every figure. */
  await near(
    page,
    'edge',
    blue.map((channel) => channel / 2),
    8,
  );
  /* One sheet in one colour is one copy, also for a sprite bound twice. */
  await near(page, 'twice', blue);
  expect(await game(page, 'extra')).toMatchObject({ copies: 1 });
  for (let at = 0; at < 10; at += 1) await setLooks(page, { 'group:enemy': { tint: `#2f6b${10 + at}` } });
  const extra = await game<{ copies: number; origin: number }>(page, 'extra');
  /* A copy of a large sheet is 16 MB, on a tablet too. */
  expect(extra.copies).toBe(8);
  expect(extra.origin).toBe(0.25);
  await setLooks(page, {});
  expect(await game(page, 'extra')).toMatchObject({ texture: 'figure' });
  await setLooks(page, BLUE);
  await near(page, 'scout', blue);
  expect(await game(page, 'drop')).toBe(0);
});

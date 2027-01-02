import { expect, test } from '@playwright/test';

/* Phaser boots inside its constructor once the page is parsed, and waits for the page otherwise. */
for (const order of ['after', 'before'] as const) {
  test(`a game made ${order} the page is parsed draws only the frames of the SDK`, async ({ page }) => {
    if (order === 'before')
      await page.addInitScript(() => {
        let parsed = false;
        document.addEventListener('DOMContentLoaded', () => (parsed = true), true);
        Object.defineProperty(document, 'readyState', { get: () => (parsed ? 'complete' : 'loading') });
      });
    await page.goto('/phaser/');
    await page.waitForFunction(() => window.__loop);

    const seen = await page.evaluate(async () => {
      const loop = window.__loop;
      /* Long enough for a loop of Phaser's own to draw. */
      await new Promise((done) => setTimeout(done, 300));
      const unasked = loop.deltas.length;
      for (let frame = 0; frame < 5; frame += 1) {
        loop.frame(1 / 60);
        await new Promise((done) => requestAnimationFrame(done));
      }
      return { bootedAtOnce: loop.bootedAtOnce, running: loop.running(), unasked, deltas: loop.deltas };
    });

    expect(seen.bootedAtOnce).toBe(order === 'after');
    expect(seen).toMatchObject({ running: false, unasked: 0 });
    expect(seen.deltas.map((delta) => Math.round(delta))).toEqual([17, 17, 17, 17, 17]);
  });
}

test('a game that is closed cleans up, although no loop runs any more', async ({ page }) => {
  await page.goto('/phaser/');
  await page.waitForFunction(() => window.__loop);
  await expect(page.locator('canvas')).toHaveCount(1);
  await page.evaluate(() => window.__loop.dispose());
  await expect(page.locator('canvas')).toHaveCount(0);
});

for (const fps of [30, 60, 120])
  test(`a timer and a sprite animation of one second take one at ${fps} frames a second`, async ({ page }) => {
    await page.goto('/phaser/');
    await page.waitForFunction(() => window.__loop);
    const ended = await page.evaluate((rate) => window.__loop.play(rate), fps);
    for (const ms of Object.values(ended)) expect(Math.abs(ms - 1000)).toBeLessThanOrEqual(2000 / 30);
  });

for (const fps of [20, 30, 60, 120])
  test(`a following camera gets as far in half a second at ${fps} frames a second`, async ({ page }) => {
    await page.goto('/phaser/');
    await page.waitForFunction(() => window.__loop);
    /* A tenth of the way in each of 30 frames, as at 60 frames a second. */
    expect(await page.evaluate((rate) => window.__loop.follow(rate), fps)).toBeCloseTo(100 * (1 - 0.9 ** 30), 1);
  });

test('a game that sets how fast its camera follows keeps that', async ({ page }) => {
  await page.goto('/phaser/');
  await page.waitForFunction(() => window.__loop);
  expect(await page.evaluate(() => window.__loop.follow(60, 0.02))).toBeCloseTo(100 * (1 - 0.98 ** 30), 1);
});

test('a following camera still arrives while the time is paused', async ({ page }) => {
  await page.goto('/phaser/');
  await page.waitForFunction(() => window.__loop);
  const left = await page.evaluate(() => {
    const before = window.__loop.follow(20);
    const at = window.__loop.paused(0);
    return 100 - before - (window.__loop.paused(200) - at);
  });
  expect(left).toBeCloseTo(0, 1);
});

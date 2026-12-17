import { expect, test } from '@playwright/test';

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });

    test('keeps the game frame running while edit holds its simulation', async ({ page }) => {
      await page.route('**/*', (route) =>
        new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
      );
      await page.goto('/?template=live-edit');
      await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
      const frame = page.frames().find((entry) => entry.url().includes('/g/live-edit/'))!;
      await expect.poll(() => frame.evaluate(() => window.__liveEditFixture?.ticks ?? 0)).toBeGreaterThan(2);
      const id = await frame.evaluate(() => window.__liveEditFixture.id);
      await page.evaluate(() => window.__host.frame.overlay.setOnScreenControls('show'));
      const controls = page.locator('[data-action="go"]');
      await expect(controls).toBeVisible();

      await page.evaluate(() => window.__host.frame.changeLiveMode('edit'));
      await expect(controls).toBeHidden();
      const held = await frame.evaluate(() => ({ ...window.__liveEditFixture }));
      await page.waitForTimeout(150);
      const idle = await frame.evaluate(() => ({ ...window.__liveEditFixture }));
      expect(idle.ticks).toBe(held.ticks);
      expect(idle.renders).toBeGreaterThan(held.renders);
      expect(idle.pauses).toBe(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await page.evaluate(() =>
        window.__host.frame.applyScene({
          schemaVersion: 1,
          game: 'counter',
          scene: 'changed',
          packAdapter: 'test',
          layers: {
            ground: { kind: 'tiles', order: 0, tiles: { '2,3': { asset: 'floor' } } },
            actors: { kind: 'objects', order: 1 },
          },
          objects: { goblin: { asset: 'goblin', layer: 'actors', pose: { x: 3, y: 4 } } },
          hd2d: {},
        }),
      );
      expect(await frame.evaluate(() => window.__liveEditFixture.scene)).toBe('changed');
      await page.evaluate(() => window.__host.frame.changeLiveMode('play'));
      await expect(controls).toBeVisible();
      await expect.poll(() => frame.evaluate(() => window.__liveEditFixture.ticks)).toBeGreaterThan(held.ticks);
      expect(await frame.evaluate(() => window.__liveEditFixture.id)).toBe(id);
      expect(await frame.evaluate(() => JSON.parse(window.__liveEditFixture.entity))).toMatchObject({
        pose: { x: 3, y: 4 },
      });
      expect(await frame.evaluate(() => JSON.parse(window.__liveEditFixture.tile))).toEqual({ asset: 'floor' });
      expect(page.frames().filter((entry) => entry.url().includes('/g/live-edit/'))).toHaveLength(1);
    });
  });
}

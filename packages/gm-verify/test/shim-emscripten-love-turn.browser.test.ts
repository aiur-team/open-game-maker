import { existsSync } from 'node:fs';

import { webkit } from 'playwright';
import { describe, expect, test } from 'vitest';

import { launchWebkit } from '../src/browser.js';
import { Player, plug, presses, serveLoveGames } from './love-controls-player.js';

const upright = { width: 390, height: 844 };
const sideways = { width: 844, height: 390 };

/* The game only ever asks for `gameplay` and `menu` (#4189). */
function turnTests() {
  test('a game gets the other controls as the phone is turned, and what was held is let go', async () => {
    const player = await Player.open('turns', true);
    const { page } = player;
    const [pad, zone, jump] = ['[data-dpad]', '[data-ogm-stick-zone="move"]', '[data-action="jump"]'].map((control) =>
      page.locator(control),
    ) as [ReturnType<typeof page.locator>, ReturnType<typeof page.locator>, ReturnType<typeof page.locator>];
    const shown = async () => [await pad.count(), await zone.count(), await jump.count()];
    try {
      await expect.poll(shown).toEqual([1, 0, 0]);
      const up = await player.center('[data-direction="up"]', 1);
      await player.touches('touchStart', [up]);
      await player.sees('held|0,up');

      await page.setViewportSize(upright);
      await expect.poll(shown).toEqual([0, 1, 1]);
      await player.sees('release|up');
      /* The thumb still lies on the screen, and does nothing there until it lifts. */
      await player.touches('touchMove', [{ ...up, y: up.y + 20 }]);
      await player.touches('touchEnd', []);

      const rest = await player.center('[data-ogm-stick-zone="move"]', 2);
      await player.touches('touchStart', [rest]);
      await player.touches('touchMove', [{ ...rest, x: rest.x + 60 }]);
      await player.sees('held|0,right');
      await page.setViewportSize(sideways);
      await expect.poll(shown).toEqual([1, 0, 0]);
      await player.sees('release|right');
      await player.touches('touchEnd', []);
      await page.waitForTimeout(400);
      const log = await player.log();
      expect(presses(log)).toEqual(['press|up', 'press|right']);
      expect(log.at(-1)).toBe('held|0');

      /* Its menu names no other set, so a turn leaves it alone. */
      const back = await player.center('[data-action="back"]', 3);
      await player.touches('touchStart', [back]);
      await player.touches('touchEnd', []);
      await expect.poll(shown).toEqual([0, 0, 1]);
      await page.setViewportSize(upright);
      await page.waitForTimeout(400);
      expect(await shown()).toEqual([0, 0, 1]);
      expect(await player.host()).toMatchObject({ pauses: 0, errors: [] });
    } finally {
      await page.close();
    }
  });

  test('a controller keeps the button that the sideways screen has no room for', async () => {
    const player = await Player.open('turns', true);
    try {
      expect(await player.page.locator('[data-action="jump"]').count()).toBe(0);
      const press = await plug(player);
      await press(0);
      await player.sees('release|space');
    } finally {
      await player.page.close();
    }
  });
}

describe('Chromium', () => {
  serveLoveGames();
  turnTests();
});
describe.skipIf(!existsSync(webkit.executablePath()))('WebKit', () => {
  serveLoveGames(launchWebkit);
  turnTests();
});

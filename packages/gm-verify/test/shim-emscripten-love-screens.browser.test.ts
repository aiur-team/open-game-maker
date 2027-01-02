import { expect, test } from 'vitest';

import { Player, presses, serveLoveGames } from './love-controls-player.js';

serveLoveGames();

test("swaps the stick for the D-pad on the game's word, and a direction held through the change goes on", async () => {
  const player = await Player.open('screens', true);
  try {
    const { page } = player;
    const [pad, zone] = [page.locator('[data-dpad]'), page.locator('[data-ogm-stick-zone="move"]')];
    const shared = () => page.locator('[data-action="jump"]').boundingBox();
    const before = await shared();
    const rest = await player.center('[data-ogm-stick-zone="move"]', 1);
    const thumb = { ...rest, x: rest.x + 60 };
    await player.touches('touchStart', [rest]);
    await player.touches('touchMove', [thumb]);
    await player.sees('held|0,right');
    const toggle = await player.center('[data-action="back"]', 2);
    await player.touches('touchStart', [thumb, toggle]);
    await expect.poll(() => pad.isVisible()).toBe(true);
    expect(await zone.count()).toBe(0);
    expect(await shared()).toEqual(before);
    /* The thumb is still down: it steers on with the pad, and nothing let go in between (#4844). */
    const arm = (direction: string) => player.center(`[data-direction="${direction}"]`, 1);
    await player.touches('touchMove', [await arm('down'), toggle]);
    await player.sees('press|down');
    expect(presses(await player.log())).toEqual(['press|right', 'press|escape', 'press|down']);
    await player.touches('touchEnd', []);
    await player.sees('release|down');
    await player.clear();

    const up = await player.center('[data-direction="up"]', 3);
    await player.touches('touchStart', [up]);
    await player.sees('held|0,up');
    await player.touches('touchStart', [up, { ...toggle, id: 4 }]);
    await expect.poll(() => zone.count()).toBe(1);
    expect(await pad.count()).toBe(0);
    expect(await shared()).toEqual(before);
    expect(await player.log()).not.toContain('release|up');
    await player.touches('touchEnd', []);
    await player.sees('release|up');
    expect(presses(await player.log())).toEqual(['press|up', 'press|escape']);
    expect(await player.host()).toMatchObject({ pauses: 0, errors: [] });
  } finally {
    await player.page.close();
  }
});

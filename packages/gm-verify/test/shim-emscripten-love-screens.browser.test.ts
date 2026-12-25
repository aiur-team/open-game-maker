import { expect, test } from 'vitest';

import { Player, presses, serveLoveGames } from './love-controls-player.js';

serveLoveGames();

test("swaps the stick for the D-pad on the game's word, and a finger held through the change lets go", async () => {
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
    await player.sees('release|right');
    expect(await zone.count()).toBe(0);
    expect(await shared()).toEqual(before);
    /* Both fingers are still down on the new screen, and do nothing there until they lift. */
    await player.touches('touchMove', [{ ...thumb, y: thumb.y - 40 }, toggle]);
    await player.touches('touchEnd', []);
    expect(presses(await player.log())).toEqual(['press|right', 'press|escape']);

    const up = await player.center('[data-direction="up"]', 3);
    await player.touches('touchStart', [up]);
    await player.sees('held|0,up');
    await player.touches('touchStart', [up, { ...toggle, id: 4 }]);
    await expect.poll(() => zone.count()).toBe(1);
    await player.sees('release|up');
    expect(await pad.count()).toBe(0);
    expect(await shared()).toEqual(before);
    await player.touches('touchEnd', []);
    expect(presses(await player.log())).toEqual(['press|right', 'press|escape', 'press|up', 'press|escape']);
    expect(await player.host()).toMatchObject({ pauses: 0, errors: [] });
  } finally {
    await player.page.close();
  }
});

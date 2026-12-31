import { expect, test } from 'vitest';

import { Player, presses, serveLoveGames } from './love-controls-player.js';

serveLoveGames();

/** Gives the host page a controller, the one device this player has. */
async function plug(player: Player) {
  await player.page.evaluate(() => {
    const button = { pressed: false, touched: false, value: 0 };
    const buttons = Array.from({ length: 17 }, () => ({ ...button }));
    const axes = [0, 0, 0, 0];
    const pad = { id: 'Pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes, buttons };
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
    dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: pad }));
    Object.assign(window, {
      padButton(index: number, down: boolean) {
        buttons[index] = { pressed: down, touched: down, value: Number(down) };
        pad.timestamp++;
      },
    });
  });
  /* Held long enough for the host's next poll of the controller, and let go for the one after. */
  return async (index: number) => {
    for (const down of [true, false]) {
      await player.page.evaluate(
        ([at, held]) => (window as unknown as { padButton(at: number, held: boolean): void }).padButton(at!, !!held),
        [index, Number(down)],
      );
      await player.page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60)))),
      );
    }
  };
}

const [SOUTH, EAST, START, RIGHT] = [0, 1, 9, 15];

test('fills the text field with a controller alone, on letters the host shows for it', async () => {
  const player = await Player.open('field', false);
  try {
    const press = await plug(player);
    /* The game asks for text when it gets Space, this controller's first button. */
    await press(SOUTH);
    const entry = player.page.locator('.ogm-handheld-text-entry[data-input="gamepad"]');
    await entry.waitFor();
    await player.clear();
    await press(SOUTH);
    await press(RIGHT);
    await press(SOUTH);
    await press(START);
    await player.sees('release|return');
    const log = await player.log();
    expect(log.filter((line) => line.startsWith('text|')).join(' ')).toBe('text|Q text|W');
    expect(await player.page.locator('.ogm-handheld-text-entry').count()).toBe(0);
    expect(await player.host()).toMatchObject({ errors: [] });
  } finally {
    await player.page.close();
  }
});

test("moves a controller's buttons to the set the game names, and back", async () => {
  const player = await Player.open('sets', false);
  try {
    const press = await plug(player);
    await press(SOUTH);
    await player.sees('release|space');
    /* East is Escape in both sets, and the game changes sets on it. */
    await press(EAST);
    await player.sees('release|escape');
    await press(SOUTH);
    await player.sees('release|e');
    await press(EAST);
    await press(SOUTH);
    await expect
      .poll(async () => presses(await player.log()))
      .toEqual(['press|space', 'press|escape', 'press|e', 'press|escape', 'press|space']);
  } finally {
    await player.page.close();
  }
});

test('takes the mouse in the pointer set and in the other one, once per click', async () => {
  const player = await Player.open('mouse', false);
  try {
    const at = await player.on(160, 90, 0);
    const clicks = async () => (await player.log()).filter((line) => line === 'mouse').length;
    const click = async (button: 'left' | 'right', total: number) => {
      await player.page.mouse.move(at.x, at.y);
      await player.page.mouse.down({ button });
      await expect.poll(clicks).toBe(total);
      await player.page.mouse.up({ button });
    };
    await click('left', 1);
    /* The game's second button opens its menu, which has no pointer. */
    await click('right', 2);
    await expect.poll(() => player.page.locator('[data-action="back"]').count()).toBe(1);
    await click('left', 3);
    await click('right', 4);
    await expect.poll(() => player.page.locator('[data-action="back"]').count()).toBe(0);
    await click('left', 5);
    await player.page.waitForTimeout(500);
    expect(await clicks()).toBe(5);
  } finally {
    await player.page.close();
  }
});

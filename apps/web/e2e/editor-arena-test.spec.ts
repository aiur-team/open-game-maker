import { expect, test, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { gameFrame } from './support/visibility';

/* The House of Loki places nothing: its arena is one picked card, its stats, Reset and Test (#3019). */

type Fixture = { mode: string; messages: { t: string; payload: { phase: string; layout: unknown } }[] };

/** The game's mode, and the arena messages it received in order. */
const game = (page: Page) =>
  gameFrame(page)!.evaluate(() => {
    const { mode, messages } = (window as unknown as { __fixture: Fixture }).__fixture;
    const arena = messages.filter(({ t }) => t === 'editor.arena');
    return { mode, arena: arena.map(({ payload: { phase, layout } }) => ({ phase, layout })) };
  });
const fight = (id: string, data: object) => [{ id, enemy: id, position: [0, 0, 0], data }];

test.describe('the arena of a game without placement', () => {
  for (const [held, viewport] of [
    ['as the device is held', undefined],
    ['on a phone held sideways', { width: 844, height: 390 }],
  ] as const) {
    test(`sends the picked enemy and its stats to the running game, ${held}`, async ({ page }) => {
      if (viewport) await page.setViewportSize(viewport);
      await openShell(page, 'The House of Loki');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const slider = (name: string) => page.getByRole('slider', { name, exact: true });
      await expect(button('Slime')).toHaveAttribute('aria-pressed', 'true');

      await button('Mage').click();
      await expect(slider('Health')).toHaveValue('10');
      await slider('Health').fill('40');
      await slider('How many').fill('2');
      await button('Test').click();
      const changed = fight('mage', { health: 40, damage: 5, speed: 1, count: 2 });
      await expect.poll(() => game(page)).toEqual({ mode: 'play', arena: [{ phase: 'play', layout: changed }] });
      await expect(button('Mage')).toBeHidden();

      await button('Edit').click();
      await expect(slider('Health')).toHaveValue('40');
      const ended = [{ phase: 'reset', layout: changed }, { phase: 'close' }];
      await expect.poll(() => game(page)).toMatchObject({ mode: 'edit', arena: [{ phase: 'play' }, ...ended] });

      await button('Reset').click();
      await expect(slider('Health')).toHaveValue('10');
      await expect(slider('How many')).toHaveValue('3');
      await button('Test').click();
      const own = fight('mage', { health: 10, damage: 5, speed: 1, count: 3 });
      await expect.poll(async () => (await game(page)).arena.at(-1)).toEqual({ phase: 'play', layout: own });

      await button('Edit').click();
      await button('Bosses').click();
      await button('Test').click();
      const boss = fight('first-boss', { health: 120, damage: 8, speed: 1, count: 1 });
      await expect.poll(async () => (await game(page)).arena.at(-1)).toEqual({ phase: 'play', layout: boss });
      await expect(page.getByRole('alert')).toHaveCount(0);
    });
  }
});

test('keeps the words of a choice whole in the narrowest panel', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openShell(page, 'The House of Loki');
  await page.getByRole('button', { name: 'Tuning', exact: true }).click();
  const options = page.getByRole('group', { name: 'Difficulty', exact: true }).getByRole('button');
  await expect(options).toHaveText(['Easy', 'Normal', 'Hard']);
  const lines = await options.evaluateAll((buttons) =>
    buttons.map((button) => {
      const text = document.createRange();
      text.selectNodeContents(button);
      return new Set([...text.getClientRects()].map(({ top }) => Math.round(top))).size;
    }),
  );
  expect(lines).toEqual([1, 1, 1]);
});

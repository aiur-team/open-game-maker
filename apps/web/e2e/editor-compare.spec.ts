import { expect, test, type Page } from '@playwright/test';

import { arenaGame, middle, openArena } from './support/editor-arena';

/* Issue 4436: Compare plays the saved values while it is held, in a running SDK game, and a long list has a filter. */

// It loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

const goblin = (name: string, health: number, damage: number, speed: number) => {
  const slider = (what: string, value: number, max: number, extra = {}) => ({
    ...{ id: `${name}.${what}`.toLowerCase(), label: what, group: name, scope: 'global', default: value, ...extra },
    ...{ path: `/globals/${name}.${what}`.toLowerCase(), widget: { kind: 'slider', min: 0, max, step: 0.05 } },
  });
  return [
    slider('Health', health, 20, { applies: 'next' }),
    slider('Damage', damage, 2.5),
    slider('Speed', speed, 3, { tier: 'advanced' }),
  ];
};
const controls = [...goblin('Scout', 2, 0.5, 1.55), ...goblin('Brute', 3, 1, 1.35), ...goblin('Chief', 5, 2, 1.7)];
const manifest = {
  controls,
  editorCategories: [
    {
      ...{ id: 'arena', label: 'Arena', icon: 'swords-crossed', canvas: 'arena' },
      subcategories: [
        {
          ...{ id: 'goblins', label: 'Goblins', kind: 'controls' },
          controls: controls.map(({ id }) => id),
        },
      ],
    },
  ],
  editor: { next: 'Next floor' },
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const globals = async (page: Page) => (await arenaGame(page)).globals;
const slider = (page: Page, group: string, name: string) =>
  page.getByRole('region', { name: group }).getByRole('slider', { name });

for (const [held, viewport] of [
  ['as the device is held', undefined],
  ['on an iPad held sideways', { width: 1180, height: 820 }],
  ['on a phone held sideways', { width: 844, height: 390 }],
] as const)
  test(`Compare plays the saved values while it is held, ${held}`, async ({ page }) => {
    if (viewport) await page.setViewportSize(viewport);
    await openArena(page, manifest);
    await expect(page.getByRole('slider')).toHaveCount(6);
    await slider(page, 'Brute', 'Health').fill('6');
    await slider(page, 'Chief', 'Damage').fill('1.5');
    await button(page, 'All').click();
    await expect(page.getByRole('slider')).toHaveCount(9);
    await slider(page, 'Brute', 'Speed').fill('1.8');
    const mine = { 'brute.health': 6, 'chief.damage': 1.5, 'brute.speed': 1.8 };
    await expect.poll(() => globals(page)).toEqual(mine);
    await button(page, 'Basic').click();
    await page.getByRole('button', { name: 'Changed 3' }).click();
    await expect(page.getByRole('slider')).toHaveCount(3);

    const compare = button(page, 'Compare');
    await compare.scrollIntoViewIfNeeded();
    const { x, y } = await middle(compare);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect.poll(() => globals(page)).toEqual({ 'brute.health': 6, 'chief.damage': 2, 'brute.speed': 1.35 });
    await expect(slider(page, 'Chief', 'Damage')).toHaveValue('2');
    await expect(slider(page, 'Brute', 'Health')).toHaveValue('6');
    await page.mouse.up();
    await expect.poll(() => globals(page)).toEqual(mine);
    await expect(slider(page, 'Chief', 'Damage')).toHaveValue('1.5');

    await button(page, 'Revert').click();
    await expect.poll(() => globals(page)).toEqual({});
    await expect(page.getByRole('slider')).toHaveCount(6);
  });

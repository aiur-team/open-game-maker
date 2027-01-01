import { expect, test, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { bridgeState } from './support/visibility';

test.use({ serviceWorkers: 'block' });

const slide = (max: number) => ({ kind: 'slider', min: 0, max, step: 1 });
const names = ['Scout', 'Brute', 'Chief', 'Archer', 'Shaman'];
/** `plan` belongs to the game: no column shows it. */
const enemies = names.map((label, at) => ({ label, health: at + 2, damage: 2, reach: 1, coins: 3, plan: [at, 7] }));
const control = {
  ...{ id: 'run.enemies', label: 'Enemies', scope: 'global', path: '/globals/run.enemies', applies: 'restart' },
  widget: {
    ...{ kind: 'table', rowLabel: 'label' },
    columns: ['health', 'damage', 'reach', 'coins'].map((key) => ({
      key,
      label: key[0]!.toUpperCase() + key.slice(1),
      widget: slide(14),
    })),
  },
  default: enemies,
};
type Command = { op: string; control: string; value?: unknown };

async function open(page: Page) {
  const saved: Command[][] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/transactions'))
      saved.push((request.postDataJSON() as { commands: Command[] }).commands);
  });
  await openShell(page, 'Goblin Cellar', {
    manifest: {
      controls: [control],
      editorCategories: [
        {
          ...{ id: 'run', label: 'Run', icon: 'dice' },
          subcategories: [{ id: 'values', label: 'Values', kind: 'controls', controls: [control.id] }],
        },
      ],
    },
  });
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await expect(slider(page, 'Scout, Health')).toBeVisible();
  return saved;
}
const slider = (page: Page, name: string) => page.getByRole('slider', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('a drag in one row is one change, and Undo brings it back', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  const saved = await open(page);
  await button(page, 'Damage').click();
  const box = (await slider(page, 'Brute, Damage').boundingBox())!;
  const at = (value: number) => box.x + 13 + ((box.width - 26) * value) / 14;
  await page.mouse.move(at(2), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(at(9), box.y + box.height / 2, { steps: 6 });
  expect(saved).toEqual([]);
  await page.mouse.up();
  await expect
    .poll(() => saved)
    .toEqual([
      [
        {
          ...{ op: 'set', control: 'run.enemies', targets: 'global' },
          value: enemies.map((row, index) => (index === 1 ? { ...row, damage: 9 } : row)),
        },
      ],
    ]);
  await button(page, 'Undo').click();
  await expect(slider(page, 'Brute, Damage')).toHaveValue('2');
});

test('every column and row is reached with keys alone', async ({ page }) => {
  const saved = await open(page);
  await button(page, 'Health').focus();
  for (let step = 0; step < 3; step += 1) await page.keyboard.press('Tab');
  await expect(button(page, 'Coins')).toBeFocused();
  await page.keyboard.press('Enter');
  for (const name of names) {
    await page.keyboard.press('Tab');
    await expect(slider(page, `${name}, Coins`)).toBeFocused();
  }
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => saved.length).toBe(1);
  await expect(slider(page, 'Shaman, Coins')).toHaveValue('4');
});

test.describe('by finger', () => {
  test.use({ hasTouch: true });
  for (const { width, height } of [
    { width: 1180, height: 820 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ])
    test(`five rows and four columns fit at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      const list = page.locator('.set').filter({ has: page.locator('.ogm-table-row') });
      expect(await list.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
      for (const name of ['Health', 'Damage', 'Reach', 'Coins'])
        expect((await button(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const columns = page.locator('.ogm-table-columns');
      expect(await columns.evaluate((bar) => bar.clientHeight)).toBeLessThan(60);
      for (const name of await columns.getByRole('button').all())
        expect(await name.evaluate((one) => one.scrollWidth - one.clientWidth)).toBeLessThanOrEqual(0);
      for (const row of await page.locator('.ogm-table-row').all())
        expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    });
});

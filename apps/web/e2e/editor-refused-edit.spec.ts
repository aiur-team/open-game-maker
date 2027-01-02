import { expect, test, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

type Fixture = { applies: { doc: { globals: Record<string, unknown> } }[] };
const lastDesign = (page: Page) =>
  gameFrame(page)!.evaluate(() => (window as unknown as { __fixture: Fixture }).__fixture.applies.at(-1)?.doc.globals);
/** From the next load on, the game refuses a design that sets this control. */
const refusesFromNextLoad = async (page: Page, control: string) => {
  await page.addInitScript((id) => {
    const refuse = (doc: { globals: Record<string, unknown> }) => doc.globals[id] !== undefined;
    Object.assign(window, { __fixtureRefuses: refuse });
  }, control);
};

test('takes a change the game refuses back at once, and the game runs on', async ({ page }) => {
  await refusesFromNextLoad(page, 'combat.damage');
  await openShell(page, 'Goblin Cellar');
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const damage = page.getByRole('slider', { name: 'Damage' });
  const shipped = await damage.inputValue();
  await damage.fill('1.5');
  await expect(page.getByText('refused by the fixture').first()).toBeVisible();
  await expect(damage).toHaveValue(shipped);
  await expect.poll(() => lastDesign(page)).toEqual({});
  expect(await bridgeState(page)).toBe('ready');
  await expect(page.locator('.screen-error')).toHaveCount(0);
});

test('takes back a saved change that a newer game refuses, and the game runs again', async ({ page }) => {
  await openShell(page, 'Goblin Cellar');
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('slider', { name: 'Damage' }).fill('1.5');
  await expect(page.getByRole('button', { name: 'Revert', exact: true })).toBeEnabled();
  await refusesFromNextLoad(page, 'combat.damage');
  await page.reload();
  await expect.poll(() => bridgeState(page)).toBe('error (apply_failed)');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Revert', exact: true }).click();
  await expect.poll(() => lastDesign(page)).toEqual({});
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await expect(page.locator('.screen-error')).toHaveCount(0);
  expect(await lastDesign(page)).toEqual({});
});

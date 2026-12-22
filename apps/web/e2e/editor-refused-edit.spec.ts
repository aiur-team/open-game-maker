import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { openShell } from './support/editor-shell';
import { buildId, installGameApi } from './support/mock-game-api';
import { bridgeOrigin, bridgeState, gameFrame } from './support/visibility';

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

test('leaves today’s editor behind the error screen, as it was', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route(`**/api/v1/games/game/builds/${buildId}/design`, async (route) => {
    const fixture = await route.fetch({ url: `${bridgeOrigin}/g/game/${buildId}/design/design.json` });
    await route.fulfill({ json: { rev: 4, buildId, doc: await fixture.json() } });
  });
  await page.route(`**/api/v1/artifacts/bytes/game/${buildId}/manifest.json`, async (route) => {
    const fixture = await route.fetch({ url: `${bridgeOrigin}/g/game/${buildId}/manifest.json` });
    const manifest = {
      ...((await fixture.json()) as object),
      editorPanels: [{ id: 'tuning', controls: ['world.dark'] }],
    };
    await route.fulfill({
      headers: {
        'content-type': 'application/octet-stream',
        'x-ogm-asset-content-type': 'application/json',
        'x-ogm-transformed-integrity': 'identity',
      },
      body: JSON.stringify(manifest),
    });
  });
  await page.goto('/g/game?mode=edit&test');
  await page.getByRole('button', { name: 'Tuning' }).click();
  await page.getByRole('switch', { name: 'Dark' }).click();
  await expect.poll(() => lastDesign(page)).toHaveProperty(['world.dark']);
  await expect(page.getByRole('button', { name: 'Revert', exact: true })).toBeEnabled();
  await refusesFromNextLoad(page, 'world.dark');
  await page.reload();
  await expect.poll(() => bridgeState(page)).toBe('error (apply_failed)');
  const error = page.locator('.screen-error');
  await expect(error).toHaveCSS('z-index', '20');
  await expect(error).toHaveCSS('top', '64px');
  await expect(error).toHaveCSS('padding-top', '0px');
  await expect(error).toHaveCSS('place-items', 'center');
});

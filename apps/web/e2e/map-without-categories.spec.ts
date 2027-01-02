import { expect, test, type Page } from '@playwright/test';

import { agentScene, at, installScene, openEditor, real, still, tap } from './support/map-scene';
import { bridgeOrigin, bridgeState } from './support/visibility';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile || real, 'each test sets its own viewport and uses the synthetic scene');

/** All four corners of a button's middle half are its own. */
async function expectReachable(page: Page, ...names: string[]) {
  for (const name of names)
    await expect
      .poll(
        () =>
          page.getByRole('button', { name, exact: true }).evaluate((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return [0.25, 0.75].flatMap((across) =>
              [0.25, 0.75].map((down) =>
                node.contains(document.elementFromPoint(x + width * across, y + height * down)),
              ),
            );
          }),
        name,
      )
      .toEqual([true, true, true, true]);
}

test('the map opens, and can be saved, when the game does not start', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openEditor(page);
  const saves = await installScene(page, agentScene());
  await page.route(`${bridgeOrigin}/frame-bootstrap/**`, (route) => route.fulfill({ status: 403, body: 'Forbidden' }));
  await page.goto('/g/game?mode=edit&scene=goblin-cave&test', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toMatch(/^error/u);
  /* The button of the other scenes stands where Back was, beside Play. */
  await expectReachable(page, 'Scenes', 'Play', 'Edit');
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Decor' }).click();
  await page.getByRole('option', { name: /^Chest a1$/i }).click();
  await tap(page, ...(at.place as [number, number]));
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled();
  expect(saves).toHaveLength(1);
  await still(page, 'game-failed', testInfo);
});

test('Replay stands clear of the map’s buttons on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page);
  await installScene(page, agentScene());
  await page.goto('/g/game?mode=edit&scene=goblin-cave&test', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Replay' })).toBeVisible({ timeout: 30_000 });
  await expectReachable(page, 'Undo', 'Redo', 'Saved', 'Replay');
});

import { expect, test } from '@playwright/test';

import { arenaGame, card, cell, creator, middle, openArena } from './support/editor-arena';

/* The creator, 2027-01-02 (#5150), of a finger: "dragging the handle left should rotate left". */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 60_000 });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  /* A tablet held sideways gets the computer's editor, and its finger is the same. */
  { width: 1180, height: 820 },
]) {
  const at = `${viewport.width}x${viewport.height}`;
  test(`the handle turns a piece the way the finger goes, at ${at}`, async ({ page }, info) => {
    test.skip(
      info.project.name !== 'phone',
      'a finger on a phone or a tablet; the mouse goes around the ring (editor-scene-tools)',
    );
    await page.setViewportSize(viewport);
    await openArena(page, { dimension: '3d', gizmos: { scout: ['rotateYaw'] } });
    const hand = await creator(page, true);
    await card(page, 'Goblin Scout').click();
    await hand.tap(await cell(page, 3, 4));
    const handle = page.getByRole('button', { name: 'Rotate', exact: true });
    await expect(handle).toBeVisible();
    const turned = async () => (await arenaGame(page)).arena?.[0]?.rotationY ?? 0;
    const ring = (await page.locator('.ev-canvas .orbit').boundingBox())!;
    const rest = await middle(handle);
    /* A finger that lands just over the middle of the flat ring, which is a few pixels high. */
    const from = { x: rest.x, y: ring.y + ring.height / 2 - 3 };
    await hand.down(from);
    for (const part of [0.25, 0.5, 0.75, 1]) await hand.move({ x: from.x - (ring.width / 2) * part, y: from.y });
    /* A quarter turn to the left, which the game counts down, and it shows it under the finger. */
    await expect.poll(turned).toBe(270);
    await page.screenshot({ path: info.outputPath(`handle-left-${at}.png`) });
    for (const part of [0.5, 0, -1]) await hand.move({ x: from.x - (ring.width / 2) * part, y: from.y });
    await expect.poll(turned).toBe(90);
    await page.screenshot({ path: info.outputPath(`handle-right-${at}.png`) });
    await hand.up();
    await expect.poll(turned).toBe(90);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(turned).toBe(0);
  });
}

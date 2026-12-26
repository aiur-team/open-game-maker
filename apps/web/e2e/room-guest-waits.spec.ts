import { expect, test } from '@playwright/test';

import {
  fixtureState,
  gameFrame,
  gameState,
  hasFakeRoom,
  openRoomPage,
  roomFake,
  welcomeWhileHostEdits,
} from './support/fake-room';

test.use({ serviceWorkers: 'block' });

test('a guest without edit access waits while the host edits, and is back in the game when the host plays', async ({
  page,
}, testInfo) => {
  await openRoomPage(page, false);
  await page.goto('/g/game?test');
  await expect.poll(() => gameState(page).then((state) => state?.bridgeState), { timeout: 5_000 }).toBe('ready');
  await expect.poll(() => hasFakeRoom(page)).toBe(true);
  const frame = gameFrame(page);
  const editor = page.locator('.game-screen.is-editing, [data-edit-frame], .watcher-overlay');
  const waiting = page.getByRole('heading', { name: 'Waiting' });
  const frameMode = () => fixtureState(frame).then((state) => state.mode);

  await welcomeWhileHostEdits(page);
  await expect(waiting).toBeVisible();
  await expect(editor).toHaveCount(0);
  await expect(page).not.toHaveURL(/mode=edit/u);
  expect((await gameState(page))?.mode).toBe('play');
  /* The game behind the card holds still, as it did behind the editor. */
  await expect.poll(frameMode).toBe('edit');
  const box = await page.getByRole('button', { name: 'Leave' }).boundingBox();
  if (testInfo.project.name === 'phone') expect(box?.height).toBeGreaterThanOrEqual(64);
  await page.screenshot({ path: testInfo.outputPath('guest-waits.png') });

  await roomFake(page, 'setState', { phase: 'playing', phaseAt: Date.now() });
  await expect(waiting).toBeHidden();
  await expect.poll(frameMode).toBe('play');

  await roomFake(page, 'setState', { phase: 'editing', phaseAt: Date.now() });
  await expect(waiting).toBeVisible();
  await expect.poll(frameMode).toBe('edit');
  /* A build load or a lost host between two edits keeps the game held. */
  await roomFake(page, 'setState', { phase: 'migrating', phaseAt: Date.now() });
  await expect(page.getByRole('heading', { name: 'Loading the new build' })).toBeVisible();
  expect(await frameMode()).toBe('edit');
  await roomFake(page, 'setState', { phase: 'pausedForHost', phaseAt: Date.now() });
  await expect(page.getByRole('heading', { name: "Kim's connection dropped" })).toBeVisible();
  expect(await frameMode()).toBe('edit');
  await expect(editor).toHaveCount(0);

  await roomFake(page, 'setState', { phase: 'playing', phaseAt: Date.now() });
  await expect(page.getByRole('heading')).toHaveCount(0);
  await expect.poll(frameMode).toBe('play');
});

test('an edit address shows a guest no editor while their access loads, nor after', async ({ page }) => {
  await openRoomPage(page, false);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  let asked = false;
  await page.route('**/api/v1/games/game', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    asked = true;
    await held;
    return route.fallback();
  });
  await page.goto('/g/game?test&mode=edit');
  await expect.poll(() => asked).toBe(true);
  const editor = page.locator('.game-screen.is-editing, [data-edit-frame]');
  await expect(editor).toHaveCount(0);
  answer();
  await expect(page).toHaveURL(/mode=play/u);
  await expect.poll(() => hasFakeRoom(page)).toBe(true);
  await welcomeWhileHostEdits(page);
  await expect(page.getByRole('heading', { name: 'Waiting' })).toBeVisible();
  await expect(editor).toHaveCount(0);
});

import { expect, test, type Page } from '@playwright/test';

import { connect } from '../../../services/rooms/test/helpers';
import { lobbyRoom } from './support/lobby-room';

test.use({ serviceWorkers: 'block' });
test.skip(({ isMobile }) => isMobile, 'one viewport covers which lobby is on top');

// Issue 3865: the app's room panel covered the game until the match began, so a guest never saw Blobs' own lobby.
test('a guest by link gets the lobby that the game shows itself, and never the app’s panel', async ({ page }) => {
  const { host, seat, load, close } = await openInvite(page, { game: true });
  const pauses: unknown[] = [];
  host.onMessage('match.pause', (pause) => pauses.push(pause));
  try {
    // Seated while the game still loads: its loading picture stays in view, with a way out.
    await expect.poll(() => seat()?.connected, { timeout: 30_000 }).toBe(true);
    await expect(page.locator('.game-loading-layer')).toBeVisible();
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('button', { name: 'Leave game' })).toBeVisible();
    await page.getByRole('button', { name: 'Resume' }).click();

    load();
    const lobby = page.frameLocator('.game-frame iframe');
    await expect(lobby.getByText('host: waiting')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.room-lobby')).toHaveCount(0);
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Resume' }).click();
    await lobby.getByRole('button', { name: 'Ready' }).click();
    await expect.poll(() => seat()?.ready).toBe(true);

    host.send('net.ready', { ready: true });
    host.send('net.start.request', {});
    await expect(lobby.getByRole('heading', { name: 'Match' })).toBeVisible();
    // A pause from the menu would have covered the lobby of everyone in the room (#3370).
    expect(pauses).toEqual([]);
    expect(await page.evaluate(() => (window as Window & { sawPanel?: boolean }).sawPanel)).toBe(false);
  } finally {
    await close();
  }
});

// A room can run an older build than the one that the API describes, so the running game has the last word.
for (const api of [false, true]) {
  const newer = api ? ', also when a newer build has one' : '';
  test(`a guest by link into a game without its own lobby gets the app’s panel${newer}`, async ({ page }) => {
    const { seat, load, close } = await openInvite(page, { game: false, api });
    try {
      const ready = page.locator('.room-lobby').getByRole('button', { name: 'Ready' });
      // As before, it doesn't wait for the game (#3538).
      if (!api) await expect(ready).toBeVisible({ timeout: 30_000 });
      load();
      await expect(page.frameLocator('.game-frame iframe').getByText('host: waiting')).toBeAttached({
        timeout: 30_000,
      });
      await ready.click();
      await expect.poll(() => seat()?.ready).toBe(true);
    } finally {
      await close();
    }
  });
}

// The panel had an Exit of its own. Without it, a guest whose game does not load needs the app's normal ways on.
test('a guest whose game with its own lobby does not load can try again or leave', async ({ page }) => {
  await page.clock.install();
  const { seat, close } = await openInvite(page, { game: true });
  try {
    await expect.poll(() => seat()?.connected, { timeout: 30_000 }).toBe(true);
    // The app gives a game 30 seconds to answer, and then once more.
    await expect(async () => {
      await page.clock.fastForward(30_000);
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Leave game' }).click();
    await expect.poll(() => new URL(page.url()).searchParams.has('room')).toBe(false);
    await expect.poll(() => seat()?.connected).not.toBe(true);
  } finally {
    await close();
  }
});

/** Opens an invite link as a guest of a host who is already seated. */
async function openInvite(page: Page, options: { game: boolean; api?: boolean }) {
  const lobby = await lobbyRoom(page, { user: 'guest', ...options });
  const host = await connect(lobby.testServer, lobby.room, 'host', 'owner');
  await page.route('**/api/v1/join/invite-1*', (route) => route.fulfill({ json: lobby.joined }));
  await page.addInitScript(() => {
    const seen = Object.assign(window, { sawPanel: false });
    new MutationObserver(() => {
      seen.sawPanel ||= document.querySelector('.room-lobby') !== null;
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto('/join/invite-1?test');
  return { ...lobby, host };
}

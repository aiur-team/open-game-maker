import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

import { connect, joinOptions, newRoom, startHarness } from '../../../services/rooms/test/helpers';
import { installAuthRoutes } from './fixtures/auth-routes';
import { buildId, installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });
test.skip(({ isMobile }) => isMobile, 'one viewport covers which lobby is on top');

// Issue 3865: the app's room panel covered the game until the match began, so a guest never saw Blobs' own lobby.
test('a guest by link gets the lobby that the game shows itself, and never the app’s panel', async ({ page }) => {
  const { room, host, guestSeat, load, close } = await openInvite(page, { game: true });
  try {
    // Seated while the game still loads: its loading picture stays in view, with a way out.
    await expect.poll(() => guestSeat()?.connected, { timeout: 30_000 }).toBe(true);
    await expect(page.locator('.game-loading-layer')).toBeVisible();
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('button', { name: 'Leave game' })).toBeVisible();
    await page.getByRole('button', { name: 'Resume' }).click();

    load();
    const lobby = page.frameLocator('.game-frame iframe');
    await expect(lobby.getByText('host: waiting')).toBeVisible({ timeout: 30_000 });
    // A menu that asked for a pause here would cover the lobby of everyone in the room.
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Resume' }).click();
    await lobby.getByRole('button', { name: 'Ready' }).click();
    await expect.poll(() => guestSeat()?.ready).toBe(true);
    expect(room.state.matchPausedBy).toBe('');

    host.send('net.ready', { ready: true });
    host.send('net.start.request', {});
    await expect(lobby.getByRole('heading', { name: 'Match' })).toBeVisible();
    expect(await page.evaluate(() => (window as Window & { sawPanel?: boolean }).sawPanel)).toBe(false);
  } finally {
    await close();
  }
});

// A room can run an older build than the one that the API describes, so the running game has the last word.
for (const api of [false, true]) {
  const newer = api ? ', also when a newer build has one' : '';
  test(`a guest by link into a game without its own lobby gets the app’s panel${newer}`, async ({ page }) => {
    const { guestSeat, load, close } = await openInvite(page, { game: false, api });
    try {
      const ready = page.locator('.room-lobby').getByRole('button', { name: 'Ready' });
      // As before, it doesn't wait for the game (#3538).
      if (!api) await expect(ready).toBeVisible({ timeout: 30_000 });
      load();
      await expect(page.frameLocator('.game-frame iframe').getByText('host: waiting')).toBeAttached({
        timeout: 30_000,
      });
      await ready.click();
      await expect.poll(() => guestSeat()?.ready).toBe(true);
    } finally {
      await close();
    }
  });
}

// The panel had an Exit of its own. Without it, a guest whose game does not load still needs the normal ways on.
test('a guest whose game with its own lobby fails to load can try again or leave', async ({ page }) => {
  const { guestSeat, load, close } = await openInvite(page, { game: true });
  try {
    await page.route('**/api/v1/artifacts/bytes/game/**', (route) => route.abort());
    load();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 100_000 });
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Leave game' }).click();
    await expect.poll(() => new URL(page.url()).searchParams.has('room')).toBe(false);
    await expect.poll(() => guestSeat()?.connected).not.toBe(true);
  } finally {
    await close();
  }
});

/**
 * Opens an invite link as a guest of a host who is already seated. `game` and `api` say who tells the app that the game
 * has its own lobby: the running build, and the API before that. The game's script arrives on `load()`.
 */
async function openInvite(page: Page, { game, api = game }: { game: boolean; api?: boolean }) {
  const harness = await startHarness();
  const address = harness.gameServer.transport.server?.address();
  if (!address || typeof address === 'string') throw new Error('rooms server did not bind');
  const room = await newRoom(harness.testServer, {
    protocol: 2,
    mode: 'per-seat',
    initialPhase: 'playing',
    gameId: 'game',
    branchId: 'main',
    buildId,
    ownerId: 'host',
    maxPlayers: 2,
    timings: { idleDisposeSec: 120 },
  });
  const host = await connect(harness.testServer, room, 'host', 'owner');
  const joined = {
    roomId: room.roomId,
    grant: (await joinOptions(room, 'guest', 'player')).grant,
    pin: { gameId: 'game', branchId: 'main', buildId },
    roomsUrl: `ws://127.0.0.1:${address.port}`,
  };
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/lobby-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"', __LOBBY_IN_GAME__: String(game) },
    write: false,
  });
  let load = (): void => undefined;
  const loading = new Promise<void>((resolve) => {
    load = resolve;
  });
  const serveFile = (type: string, body: string) => ({
    contentType: 'application/octet-stream',
    headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
    body,
  });

  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability: 'player' } }),
  );
  await page.route('**/api/v1/games/game', (route) =>
    route.fulfill({
      json: {
        id: 'game',
        ownerId: 'host',
        title: 'Goblin Cellar',
        canEdit: false,
        visibility: 'listed',
        ...(api ? { lobbyInGame: true } : {}),
      },
    }),
  );
  await page.route('**/api/v1/join/invite-1*', (route) => route.fulfill({ json: joined }));
  await page.route('**/api/v1/rooms/*/grant', (route) => route.fulfill({ json: joined }));
  await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
    route.fulfill(serveFile('text/html', '<html><body><script type="module" src="./game.js"></script></body></html>')),
  );
  await page.route('**/api/v1/artifacts/bytes/game/**/game.js', async (route) => {
    await loading;
    await route.fulfill(serveFile('text/javascript', bundle.outputFiles[0]!.text));
  });
  await page.addInitScript(() => {
    const seen = Object.assign(window, { sawPanel: false });
    new MutationObserver(() => {
      seen.sawPanel ||= document.querySelector('.room-lobby') !== null;
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto('/join/invite-1?test');
  return {
    room,
    host,
    guestSeat: () => [...room.state.seats].find(({ userId }) => userId === 'guest'),
    load,
    close: () => harness.testServer.shutdown(),
  };
}

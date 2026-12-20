import { createServer } from 'node:net';

import { expect, test } from '@playwright/test';

import { joinOptions, newRoom, startHarness } from '../../../services/rooms/test/helpers';
import { installAuthRoutes } from './fixtures/auth-routes';
import { buildId, installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });

// Issue 3538: the loading cover ignores pointers, so a plain hit test reached Ready while the cover still hid it.
test('an invited player sees the room Ready panel over a game that is still loading', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one viewport covers the stacking order');
  test.setTimeout(120_000);
  const port = await availablePort();
  const harness = await startHarness({}, port);
  try {
    const room = await newRoom(harness.testServer, {
      protocol: 2,
      initialPhase: 'playing',
      gameId: 'game',
      branchId: 'main',
      buildId,
      maxPlayers: 2,
      timings: { idleDisposeSec: 120 },
    });
    const { grant } = await joinOptions(room, 'guest', 'player');
    const joined = {
      roomId: room.roomId,
      grant,
      pin: { gameId: 'game', branchId: 'main', buildId },
      roomsUrl: `ws://127.0.0.1:${port}`,
    };
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await page.route('**/api/v1/join/invite-1*', (route) => route.fulfill({ json: joined }));
    await page.route('**/api/v1/rooms/*/grant', (route) => route.fulfill({ json: joined }));
    // The game's bytes never arrive, so the loading layer stays up for the whole test.
    await page.route('**/api/v1/artifacts/bytes/game/**', () => undefined);

    await page.goto('/join/invite-1?test');
    const ready = page.locator('.room-lobby').getByRole('button', { name: 'Ready' });
    await expect(ready).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.game-loading-layer')).toBeVisible();
    await expect(page.locator('.game-loading-layer')).not.toHaveClass(/is-done/);

    // Let the cover take hits so the hit test reports what is painted on top, not what accepts pointers.
    await page.addStyleTag({
      content: '.game-loading-layer, .game-loading-layer * { pointer-events: auto !important; }',
    });
    const box = await ready.boundingBox();
    expect(box).not.toBeNull();
    const onTop = await ready.evaluate(
      (button, [x, y]) => button.contains(document.elementFromPoint(x!, y!)),
      [box!.x + box!.width / 2, box!.y + box!.height / 2],
    );
    expect(onTop).toBe(true);
  } finally {
    await harness.testServer.shutdown();
  }
});

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no local test port');
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  return address.port;
}

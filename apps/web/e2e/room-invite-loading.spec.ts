import { createServer } from 'node:net';

import { expect, test, type Page } from '@playwright/test';

import { joinOptions, newRoom, startHarness } from '../../../services/rooms/test/helpers';
import { installAuthRoutes } from './fixtures/auth-routes';
import { buildId, installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });

type Harness = Awaited<ReturnType<typeof startHarness>>;

// Issue 3538: the loading cover ignores pointers, so a plain hit test reached Ready while the cover still hid it.
test('an invited player sees the room Ready panel over a game that is still loading', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one viewport covers the stacking order');
  test.setTimeout(120_000);
  const port = await availablePort();
  const harness = await startHarness({}, port);
  try {
    await openLobby(page, harness, port, 'player');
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

// Kevin 2026-12-20: every lobby button is the same size, and leaving is a red Exit.
for (const [role, labels] of [
  ['player', ['Ready', 'Exit']],
  ['owner', ['Ready', 'Start', 'Exit']],
] as const) {
  test(`the ${role} lobby buttons are all the same size`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets each review viewport itself');
    test.setTimeout(120_000);
    const port = await availablePort();
    const harness = await startHarness({}, port);
    try {
      await openLobby(page, harness, port, role);
      const lobby = page.locator('.room-lobby');
      await expect(lobby.getByRole('button', { name: 'Ready' })).toBeVisible({ timeout: 30_000 });
      await expect(lobby.getByRole('button', { name: 'Exit', exact: true })).toHaveClass(/ogm-tone-danger/);
      for (const { scale, ...size } of [
        { width: 390, height: 844, scale: 1 },
        { width: 844, height: 390, scale: 1 },
        { width: 1280, height: 800, scale: 1 },
        // The Text size setting scales every label; the buttons must stay matched at its largest step.
        { width: 390, height: 844, scale: 2 },
      ]) {
        await page.evaluate(
          (value) => document.documentElement.style.setProperty('--ogm-text-scale', value),
          String(scale),
        );
        await page.setViewportSize(size);
        const boxes = await Promise.all(
          labels.map((name) => lobby.getByRole('button', { name, exact: true }).boundingBox()),
        );
        for (const box of boxes) {
          expect(box).not.toBeNull();
          expect(Math.abs(box!.width - boxes[0]!.width)).toBeLessThan(1);
          expect(Math.abs(box!.height - boxes[0]!.height)).toBeLessThan(1);
        }
      }
    } finally {
      await harness.testServer.shutdown();
    }
  });
}

/** Opens an invitation into a playing room whose game never finishes loading. */
async function openLobby(page: Page, harness: Harness, port: number, role: 'player' | 'owner'): Promise<void> {
  const room = await newRoom(harness.testServer, {
    protocol: 2,
    initialPhase: 'playing',
    gameId: 'game',
    branchId: 'main',
    buildId,
    ownerId: 'owner',
    maxPlayers: 2,
    timings: { idleDisposeSec: 120 },
  });
  const { grant } = await joinOptions(room, role === 'owner' ? 'owner' : 'guest', role);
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
}

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no local test port');
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  return address.port;
}

import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';
import { build } from 'esbuild';

import { joinOptions, newRoom, startHarness } from '../../../../services/rooms/test/helpers';
import { installAuthRoutes } from '../fixtures/auth-routes';
import { buildId, installGameApi } from './mock-game-api';

/**
 * A room on a real rooms server for the small game in fixtures/lobby-game.ts, and the app's API as `user` sees it.
 * `game` and `api` say who tells the app that the game has its own lobby: the running build, and the API before that.
 * The game's script arrives on `load()`. With `countsPresses` it lists the presses it gets in `window.__presses`.
 */
export async function lobbyRoom(
  page: Page,
  {
    user,
    game,
    api = game,
    countsPresses = false,
  }: { user: 'host' | 'guest'; game: boolean; api?: boolean; countsPresses?: boolean },
) {
  const { testServer, gameServer } = await startHarness();
  const address = gameServer.transport.server?.address();
  if (!address || typeof address === 'string') throw new Error('rooms server did not bind');
  const room = await newRoom(testServer, {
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
  const joined = {
    roomId: room.roomId,
    grant: (await joinOptions(room, user, user === 'host' ? 'owner' : 'player')).grant,
    pin: { gameId: 'game', branchId: 'main', buildId },
    roomsUrl: `ws://127.0.0.1:${address.port}`,
  };
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../fixtures/lobby-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: {
      __GM_BUILD__: '"test"',
      __LOBBY_IN_GAME__: String(game),
      __COUNTS_PRESSES__: String(countsPresses),
    },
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
  // Only an account that may make games has Invite in the app's menu.
  const capability = user === 'host' ? 'creator' : 'player';
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability } }),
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
  await page.route('**/api/v1/rooms/*/grant', (route) => route.fulfill({ json: joined }));
  await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
    route.fulfill(serveFile('text/html', '<html><body><script type="module" src="./game.js"></script></body></html>')),
  );
  await page.route('**/api/v1/artifacts/bytes/game/**/game.js', async (route) => {
    await loading;
    await route.fulfill(serveFile('text/javascript', bundle.outputFiles[0]!.text));
  });
  return {
    testServer,
    room,
    joined,
    seat: () => [...room.state.seats].find(({ userId }) => userId === user),
    load,
    close: () => testServer.shutdown(),
  };
}

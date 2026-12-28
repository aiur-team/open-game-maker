import { fileURLToPath } from 'node:url';

import { expect, type Frame, type Page } from '@playwright/test';
import { build } from 'esbuild';

import {
  FRAME_OBSERVER,
  FRAME_OBSERVER_FILE,
  observeFrameHtml,
} from '../../../../services/games-host/src/frame-observer';
import { installAuthRoutes } from '../fixtures/auth-routes';
import type { KeyboardGame } from '../fixtures/keyboard-game';
import { installGameApi } from './mock-game-api';
import { gameFrame } from './visibility';

let bundled: Promise<Buffer> | undefined;
const bundle = () =>
  (bundled ??= build({
    entryPoints: [fileURLToPath(new URL('../fixtures/keyboard-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"' },
    write: false,
  }).then(({ outputFiles }) => Buffer.from(outputFiles[0]!.contents)));

type GameWindow = Window & { __keyboardGame?: KeyboardGame };

export const gameState = (frame: Frame) => frame.evaluate(() => (window as GameWindow).__keyboardGame?.state());
export const openInGame = (frame: Frame, screen: Exclude<keyof KeyboardGame, 'state'>) =>
  frame.evaluate((name) => (window as GameWindow).__keyboardGame![name](), screen);

/** Serves the keyboard game as the games host does, with the script that it puts into every game. */
export async function installKeyboardGame(
  page: Page,
  { capability = 'creator', keys = 'canvas' }: { capability?: 'creator' | 'player'; keys?: 'canvas' | 'window' } = {},
): Promise<void> {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  if (capability === 'player') {
    await page.route('**/api/v1/me', (route) =>
      route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability } }),
    );
    await page.route('**/api/v1/games/game', (route) =>
      route.fulfill({ json: { id: 'game', ownerId: 'u2', title: 'Goblin Cellar', canPlay: true, canEdit: false } }),
    );
  }
  const html = `<!doctype html><html data-keys="${keys}"><script type="module" src="./game.js"></script></html>`;
  const files = {
    'index.html*': ['text/html', observeFrameHtml(html)],
    'game.js': ['text/javascript', await bundle()],
    [FRAME_OBSERVER_FILE]: ['text/javascript', FRAME_OBSERVER],
  } as const;
  for (const [name, [type, body]] of Object.entries(files))
    await page.route(`**/api/v1/artifacts/bytes/game/**/${name}`, (route) =>
      route.fulfill({
        contentType: 'application/octet-stream',
        headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
        body: body as string | Buffer,
      }),
    );
}

/** The game on its title, with the loading screen gone. */
export async function shownKeyboardGame(page: Page): Promise<Frame> {
  const open = async () => {
    const frame = gameFrame(page);
    return frame && (await gameState(frame).catch(() => undefined))?.open;
  };
  await expect.poll(open, { timeout: 60_000 }).toBe('title');
  await expect(page.getByRole('progressbar', { name: 'Loading' })).toBeHidden();
  return gameFrame(page)!;
}

/** Opens the keyboard game by its address. */
export async function openKeyboardGame(
  page: Page,
  options?: Parameters<typeof installKeyboardGame>[1],
): Promise<Frame> {
  await installKeyboardGame(page, options);
  await page.goto('/g/game?test');
  return shownKeyboardGame(page);
}

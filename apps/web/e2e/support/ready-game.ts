import { expect, type Page } from '@playwright/test';

type Hooks = Window & {
  __ogmHost?: { game?: { bridgeState: string } };
  __fixture?: { send(type: string, payload: object): void };
};

/** Opens the fixture game and lets it draw its first picture, so that its menu is a running game's pause menu. */
export async function openReadyGame(page: Page): Promise<void> {
  // eslint-disable-next-line no-restricted-properties
  const bridge = `http://127.0.0.1:${process.env.OGM_WEB_BRIDGE_PORT ?? '10001'}/frame-bootstrap/`;
  await page.goto('/g/game?test');
  await expect
    .poll(() => page.evaluate(() => (window as Hooks).__ogmHost?.game?.bridgeState), { timeout: 30_000 })
    .toBe('ready');
  const frame = page.frames().find((candidate) => candidate.url().startsWith(bridge));
  if (!frame) throw new Error('Bridge fixture frame is missing');
  await frame.evaluate(() => (window as Hooks).__fixture!.send('load.frame', {}));
}

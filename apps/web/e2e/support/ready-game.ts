import { expect, type Page } from '@playwright/test';

import { bridgeState, gameFrame } from './visibility';

/** Opens the fixture game and lets it draw its first picture, so that its menu is a running game's pause menu. */
export async function openReadyGame(page: Page): Promise<void> {
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await gameFrame(page)!.evaluate(() =>
    (window as Window & { __fixture: { send(type: string, payload: object): void } }).__fixture.send('load.frame', {}),
  );
}

/** When a player can use the game in the shell: one definition for playtest and the slow-phone check. */
import type { Locator, Page } from 'playwright';
import { hostControl, labelled } from '../src/qa/host-control';

/** Waits until the game in the shell answers the app, also after a reload. */
export async function bridgeReady(page: Page): Promise<void> {
  await page.locator('.game-frame iframe').waitFor({ state: 'visible', timeout: 30_000 });
  const state = await page.waitForFunction(
    () => {
      const status = (window as unknown as { __ogmHost?: { game?: { bridgeState?: string } } }).__ogmHost?.game
        ?.bridgeState;
      return status === 'ready' || status === 'error' ? status : false;
    },
    null,
    { timeout: 30_000 },
  );
  if ((await state.jsonValue()) !== 'ready') throw new Error('game bridge did not become ready');
}

/** The shell's loading layer covers the game, and takes taps, until the game reports its first frame. */
export async function waitForGameShown(page: Page, timeout: number): Promise<void> {
  await page
    .waitForFunction(() => document.querySelector('.game-loading-layer:not(.is-done)') === null, null, { timeout })
    .catch(() => {
      throw new Error(`the game was still loading after ${timeout / 1000} s`);
    });
  if (await page.getByRole('button', { name: 'Try again', exact: true }).isVisible())
    throw new Error('the shell gave up loading the game (its load stalled)');
}

/** The control a manifest tap step names: the host's own, or the game's by its words. */
export function tapTarget(page: Page, text: string): Locator {
  return hostControl(page, text) ?? labelled(page.frameLocator('.game-frame iframe'), text).first();
}

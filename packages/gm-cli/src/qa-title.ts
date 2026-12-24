/**
 * Opening a game at its title, for the checks that reload it. No imports but types: ops/bin/ogm-qa-phone-performance runs
 * this file as it is, and Node finds no `./other.js` beside a `.ts` file.
 */
import type { tapGameStep } from './qa-tap-path.js';

type Page = Parameters<typeof tapGameStep>[0];

export const SETTLE_MS = 1_200;
/* The app's loading picture lies over a game that already has its buttons. */
const LOADING = '.game-loading-layer';
const RESTART = '[data-part="restart"]';

/** Runs in the page before the shell boots: drop the held game a previous page left for this tab to resume. */
export function forgetAway(): void {
  /* It runs in the game's frame too, whose sandbox refuses storage; that must not count as a game error. */
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith('ogm.away.')) sessionStorage.removeItem(key);
  } catch {
    return;
  }
}

/** A game's visible control by its words, or by its accessible name when it shows only an icon (`labelled` in gm-verify). */
export function titleButton(page: Page, label: string) {
  const game = page.frameLocator('.game-frame iframe');
  return game
    .getByText(label, { exact: true })
    .or(game.getByRole('button', { name: label, exact: true }))
    .filter({ visible: true })
    .first();
}

/**
 * Wait until a player could take the first step from the title: its button shows, with no loading picture and no menu
 * over it. A match that the player's stored save brings back opens paused under the app's menu, whose Restart leads to
 * the title. Without a first step the game itself has to be there. False if the title doesn't come in time.
 */
export async function reachTitle(page: Page, first: string | undefined, timeoutMs: number): Promise<boolean> {
  const button = first === undefined || /^(?:@|host:|type:)/u.test(first) ? undefined : titleButton(page, first);
  const restart = page.locator(RESTART).filter({ visible: true }).first();
  let since: number | undefined;
  for (const end = Date.now() + timeoutMs; Date.now() < end; await page.waitForTimeout(200)) {
    if (await restart.isVisible()) {
      since = undefined;
      await restart.tap({ timeout: Math.max(1, end - Date.now()) }).catch(() => undefined);
    } else if ((await page.locator(LOADING).first().isVisible()) || (button && !(await button.isVisible()))) {
      since = undefined;
    } else {
      since ??= Date.now();
      if (Date.now() - since >= SETTLE_MS) return true;
    }
  }
  return false;
}

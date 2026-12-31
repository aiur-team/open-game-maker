/**
 * The Back rule of the play check (#2180): every screen but the title and live play shows the host Back, and the game
 * menu has Leave game.
 */
import { tapGameStep } from '@ogm/gm-verify';
import { reachTitle, SETTLE_MS } from './qa-title.js';

export { forgetAway } from './qa-title.js';

type Page = Parameters<typeof tapGameStep>[0];

/** `back: null` is a screen the check could not look at; `why` says which. */
export type ScreenResult = { id: string; back: boolean | null; why?: string; unreached?: boolean };

const BACK = '.studio-back-button';
const NAME_CANCEL = 'dialog[data-gm-text-entry][open] button[aria-label="Cancel"]';
const MENU = '.studio-menu-button:not(.studio-back-button)';
const BACK_WAIT_MS = 10_000;

const shown = (page: Page, selector: string, timeout: number) =>
  page
    .locator(selector)
    .first()
    .waitFor({ state: 'visible', timeout })
    .then(
      () => true,
      () => false,
    );

/** WebKit's error for a fetch the page's own navigation cancelled ("Fetch API cannot load <url> due to access control checks."). */
export function navigationAbort(message: string): boolean {
  return /due to access control checks\.?$/u.test(message.trim());
}

/**
 * Which page errors count against the game around the walk's own reloads. From a reload's start until the new document
 * commits, every error comes from the document being left, whatever its text: the navigation cancels its fetches and
 * the game rejects with its own error (#3506). The new document's errors count, boot included; only WebKit's late
 * navigation-cancelled fetch error is dropped until the reload ends (#2213). Errors outside a reload always count.
 */
export function reloadFaults(page: Page) {
  let reloading = false;
  let leaving = false;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) leaving = false;
  });
  return {
    async reload(open: () => Promise<void>): Promise<void> {
      reloading = leaving = true;
      try {
        await open();
      } finally {
        reloading = leaving = false;
      }
    },
    keep: (message: string) => !leaving && !(reloading && navigationAbort(message)),
  };
}

/**
 * Reload to the title before each screen, tap its path and look for the host Back. `timeoutMs` is for one tap: on a
 * loaded host one took 18 s with nothing over the button.
 */
export async function walkBackScreens(
  page: Page,
  screens: readonly { id: string; tap: string[] }[],
  options: { reload(): Promise<void>; deadline: number; timeoutMs: number; titleMs: number },
): Promise<ScreenResult[]> {
  const results: ScreenResult[] = [];
  const game = page.frameLocator('.game-frame iframe');
  for (const { id, tap } of screens) {
    /* A path ending on the host's own Confirm, Back or keyboard opens a host screen, not a game screen. */
    if (/^(?:host:(?:confirm|cancel)$|type:)/u.test(tap.at(-1)!)) continue;
    if (Date.now() >= options.deadline) {
      results.push({ id, back: null, why: 'out of time' });
      continue;
    }
    let step = '';
    try {
      await options.reload();
      if (!(await reachTitle(page, tap[0]!, Math.min(options.titleMs, options.deadline - Date.now())))) {
        const late = Date.now() >= options.deadline;
        results.push(
          late
            ? { id, back: null, why: 'out of time' }
            : { id, back: null, unreached: true, why: 'the title did not appear' },
        );
        continue;
      }
      for (step of tap) {
        await tapGameStep(page, game, step, options.timeoutMs);
        await page.waitForTimeout(SETTLE_MS);
      }
    } catch {
      results.push(
        step
          ? { id, back: null, unreached: true, why: `could not tap "${step}"` }
          : { id, back: null, why: 'the game did not reload' },
      );
      continue;
    }
    /* A loaded host can take seconds to relay the game's Back to the shell; only a passing screen returns early. */
    const back = await shown(page, BACK, BACK_WAIT_MS);
    /* A browser closed by the deadline shows nothing: that is no verdict on the screen. */
    results.push(!back && page.isClosed() ? { id, back: null, why: 'out of time' } : { id, back });
  }
  return results;
}

/** A run that ended meanwhile may ask for the player's name, over the menu button and the controls (#4988). */
export async function cancelName(page: Page, timeoutMs: number): Promise<void> {
  const cancel = page.locator(NAME_CANCEL).first();
  if (await cancel.isVisible()) await cancel.tap({ timeout: timeoutMs });
}

/**
 * Open the game menu the way a player does and look for Leave game; false also when there is no menu to open. Leave game
 * is found by its accessible name, a button or a link, so the menu's markup can change without breaking the check.
 */
export async function menuHasLeaveGame(page: Page, timeoutMs: number): Promise<boolean> {
  const leave = page
    .getByRole('button', { name: 'Leave game', exact: true })
    .or(page.getByRole('link', { name: 'Leave game', exact: true }))
    .filter({ visible: true })
    .first();
  if (await leave.isVisible()) return true;
  if (!(await shown(page, MENU, timeoutMs))) return false;
  await cancelName(page, timeoutMs);
  await page.locator(MENU).first().tap({ timeout: timeoutMs });
  return leave.waitFor({ state: 'visible', timeout: timeoutMs }).then(
    () => true,
    () => false,
  );
}

export function judgeScreens(observation: { screens?: ScreenResult[]; leaveGame?: boolean; target?: string }): {
  failures: string[];
  unchecked: string[];
} {
  const where = observation.target ? ` (${observation.target})` : '';
  const failures: string[] = [];
  const unchecked: string[] = [];
  if (observation.screens && !observation.screens.length)
    unchecked.push('no screen between the title and play is declared, so Back was not checked');
  for (const screen of observation.screens ?? []) {
    if (screen.back === false) failures.push(`screen "${screen.id}" has no Back${where}`);
    else if (screen.unreached) failures.push(`screen "${screen.id}" was not reached: ${screen.why}${where}`);
    else if (screen.back === null) unchecked.push(`screen "${screen.id}" was not checked for Back: ${screen.why}`);
  }
  if (observation.leaveGame === false) failures.push(`the game menu has no Leave game${where}`);
  return { failures, unchecked };
}

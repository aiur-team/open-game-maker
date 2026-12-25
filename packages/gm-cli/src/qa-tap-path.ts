/** Take one step of a game's play path as a player would: in the game's frame, or on OGM's own controls. */
import { hostControl, labelled } from '@ogm/gm-verify';
type Page = Awaited<ReturnType<Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>['newPage']>>;
type Locator = ReturnType<Page['locator']>;
type GameFrame = ReturnType<Page['frameLocator']>;

/** How long a game that was handed a save has to ask for a name before its name steps count as done. */
const SAVED_WAIT_MS = 3_000;
/** A press that outlasts a game tick, for a button the game reads as held. */
const PRESS_MS = 200;

async function firstShown(page: Page, places: readonly Locator[], waitMs: number): Promise<Locator | undefined> {
  for (const end = Date.now() + waitMs; ; await page.waitForTimeout(200)) {
    for (const place of places) if (await place.isVisible()) return place;
    if (Date.now() >= end) return undefined;
  }
}

/**
 * A new game has to ask for its name, or the step fails. Only a game the shell handed a save can go on without asking:
 * its title offers Continue instead.
 */
async function continuesSave(page: Page, places: readonly Locator[]): Promise<boolean> {
  const restored = await page.evaluate(() =>
    ((window as unknown as { __playTrace?: { t: string }[] }).__playTrace ?? []).some(({ t }) => t === 'save.restored'),
  );
  return restored && !(await firstShown(page, places, SAVED_WAIT_MS));
}

/** Types a short plain name in OGM's field or in the game's own: a phone can type nowhere else. */
async function typeText(page: Page, game: GameFrame, text: string, timeout: number): Promise<void> {
  if (!/^[A-Za-z0-9][A-Za-z0-9 '-]{0,23}$/u.test(text))
    throw new Error('type: takes up to 24 plain letters, digits, spaces, hyphens and apostrophes');
  const keyboard = page.locator('dialog[data-gm-text-entry][open]');
  const field = game.getByRole('textbox').filter({ visible: true }).first();
  if (await continuesSave(page, [keyboard, field])) return;
  const end = Date.now() + timeout;
  const shown = await firstShown(page, [keyboard, field], timeout);
  const input = shown === field ? field : keyboard.locator('input');
  if (shown === field || (await input.count())) {
    /* Not pressSequentially: it can move the caret to the start of a field that already holds text. */
    await input.focus({ timeout });
    await page.keyboard.type(text);
    return;
  }
  /* An app from before #3833 has letters for everybody and no field. */
  for (const letter of text) {
    const key = new RegExp(`^${letter === ' ' ? 'space' : letter}$`, 'iu');
    await keyboard.getByRole('button', { name: key }).tap({ timeout: Math.max(1_000, end - Date.now()) });
  }
}

/** Holds the on-screen button of one declared action, whatever its label says. */
async function pressAction(page: Page, action: string, timeout: number): Promise<void> {
  const button = page
    .locator(`button[data-action=${JSON.stringify(action)}]:not([aria-disabled="true"])`)
    .filter({ visible: true })
    .first();
  await button.tap({ timeout, trial: true });
  /* In one go on the button itself: the press can take the button off the screen before the thumb lifts. */
  await button.evaluate(
    async (target, ms) => {
      const touch = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'touch' };
      target.dispatchEvent(new PointerEvent('pointerdown', touch));
      await new Promise((done) => setTimeout(done, ms));
      target.dispatchEvent(new PointerEvent('pointerup', touch));
    },
    PRESS_MS,
    { timeout },
  );
}

export async function tapGameStep(page: Page, game: GameFrame, text: string, timeout: number): Promise<void> {
  if (text.startsWith('type:')) return typeText(page, game, text.slice(5), timeout);
  if (text.startsWith('host:') && !['host:confirm', 'host:cancel', 'host:done'].includes(text))
    return pressAction(page, text.slice(5), timeout);
  const host = hostControl(page, text);
  if (host) {
    if (text === 'host:done' && (await continuesSave(page, [host]))) return;
    await host.tap({ timeout });
    return;
  }
  if (!text.startsWith('@')) {
    await labelled(game, text).filter({ visible: true }).first().tap({ timeout });
    return;
  }
  const coordinates = /^@(0(?:\.\d+)?|1(?:\.0+)?),(0(?:\.\d+)?|1(?:\.0+)?)$/u.exec(text);
  if (!coordinates) throw new Error('invalid normalized canvas tap coordinates');
  const canvas = game.locator('canvas').filter({ visible: true }).first();
  const box = await canvas.boundingBox({ timeout });
  if (!box) throw new Error('game canvas is not visible for tap');
  await canvas.tap({
    position: {
      x: Math.min(box.width - 0.01, box.width * Number(coordinates[1])),
      y: Math.min(box.height - 0.01, box.height * Number(coordinates[2])),
    },
    /* A game that takes touches has OGM's touch surface over it, which passes a finger's tap on. */
    force: true,
    timeout,
  });
}

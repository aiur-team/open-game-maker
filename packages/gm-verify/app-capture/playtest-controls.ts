/** How the playtest bot performs one move in the app shell: a key, a tap on the board, or a touch on a host control. */
import type { CDPSession, Frame, Locator, Page } from 'playwright';

import type { BotMove, PlaytestRun } from '../src/qa/playtest';

/** How far a stick push drags from where the thumb lands, in CSS pixels (past the host stick's full travel). */
const STICK_REACH = 40;
const TAP_MS = 80;
const HOLD_MS = 400;

/** The board rect in page pixels, or the whole game frame when the game declares none. */
export async function boardBox(frame: Frame) {
  const box = await (await frame.frameElement()).boundingBox();
  if (!box) throw new Error('game frame is hidden');
  const board = await frame.evaluate(() => {
    const rect = document.querySelector('[data-gm-play-area]')?.getBoundingClientRect();
    return rect && rect.width > 0 ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : null;
  });
  const scale = box.width / (await frame.evaluate(() => innerWidth));
  return board
    ? {
        x: box.x + board.x * scale,
        y: box.y + board.y * scale,
        width: board.width * scale,
        height: board.height * scale,
      }
    : box;
}

/**
 * Where a thumb would land on a host control, or null when it is hidden, disabled or covered. A floating stick zone is
 * touched low in its inner half, away from the buttons stacked on the far side.
 */
async function controlPoint(control: Locator): Promise<{ x: number; y: number } | null> {
  if (!(await control.isVisible().catch(() => false))) return null;
  return control.evaluate((element) => {
    if (element.getAttribute('aria-disabled') === 'true') return null;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const zone = element.hasAttribute('data-ogm-stick-zone');
    const left = element.getAttribute('data-ogm-safe-side') !== 'right' && rect.left < innerWidth / 2;
    const x = zone ? rect.left + rect.width * (left ? 0.3 : 0.7) : rect.left + rect.width / 2;
    const y = zone ? rect.top + rect.height * 0.6 : rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return hit && (hit === element || element.contains(hit)) ? { x, y } : null;
  });
}

/** Presses one point for `ms`, with real touch events (Chromium's CDP): the overlay sees what a thumb makes. */
async function press(page: Page, touch: CDPSession, point: { x: number; y: number }, ms: number) {
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.waitForTimeout(ms);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** A stick where a thumb lands on it: the stick itself, else its floating zone. */
async function stickPoint(page: Page, stick: string) {
  return (
    (await controlPoint(page.locator(`[data-stick="${stick}"]`).first())) ??
    (await controlPoint(page.locator(`[data-ogm-stick-zone="${stick}"]`).first()))
  );
}

/**
 * Touches a control the host draws on the phone. Returns the name it counts under (`move stick`, `attack`), or null
 * when the game shows no such control right now.
 */
async function touchControl(
  page: Page,
  touch: CDPSession,
  move: Extract<BotMove, { kind: 'stick' | 'stick-tap' | 'button' }>,
  holdMs: number,
): Promise<string | null> {
  if (move.kind === 'button') {
    const button = page.locator(`button[data-action="${move.action}"]`).first();
    const point = await controlPoint(button);
    if (!point) return null;
    await press(page, touch, point, (await button.getAttribute('data-behavior')) === 'hold' ? HOLD_MS : TAP_MS);
    return move.action;
  }
  const point = await stickPoint(page, move.stick);
  if (!point) return null;
  if (move.kind === 'stick-tap') {
    await press(page, touch, point, TAP_MS);
    return move.action;
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  for (let step = 1; step <= 4; step++)
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: point.x + (move.dx * STICK_REACH * step) / 4, y: point.y + (move.dy * STICK_REACH * step) / 4 },
      ],
    });
  await page.waitForTimeout(holdMs);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  return `${move.stick} stick`;
}

/**
 * The bot's hand for one run: plays each move, and counts control touches by name. A control the game hides at that
 * moment (a menu, a death screen) is skipped; `report` fails the run only when the bot found none of them all run.
 */
export function botHand(page: Page, frame: Frame) {
  let session: CDPSession | undefined;
  const played: Record<string, number> = {};
  return {
    async play(move: BotMove, holdMs: number): Promise<void> {
      if (move.kind === 'key') await page.keyboard.press(move.key, { delay: 40 });
      else if (move.kind === 'tap') {
        const box = await boardBox(frame);
        await page.touchscreen.tap(box.x + move.x * box.width, box.y + move.y * box.height);
      } else {
        session ??= await page.context().newCDPSession(page);
        const name = await touchControl(page, session, move, holdMs);
        if (name) played[name] = (played[name] ?? 0) + 1;
      }
    },
    report(run: PlaytestRun): void {
      if (Object.keys(played).length) run.played = played;
      else run.failures.push("controls: the bot found none of the game's on-screen controls to touch");
    },
  };
}

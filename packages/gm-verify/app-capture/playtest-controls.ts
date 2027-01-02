/** How the playtest bot performs one move in the app shell: a key, a tap on the board, or a touch on a host control. */
import type { CDPSession, Frame, Locator, Page } from 'playwright';

import { controlActions, type BotControls, type BotMove, type PlaytestRun } from '../src/qa/playtest';

/** How far a stick push drags from where the thumb lands, in CSS pixels (past the host stick's 50 px full travel). */
const STICK_REACH = 60;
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
async function press(page: Page, touch: Pick<CDPSession, 'send'>, point: { x: number; y: number }, ms: number) {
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
export async function touchControl(
  page: Page,
  touch: Pick<CDPSession, 'send'>,
  move: Extract<BotMove, { kind: 'stick' | 'stick-tap' | 'button' }>,
  holdMs: number,
  /** Holds a button this long too, instead of tapping one that only wants a tap. */
  buttonMs?: number,
): Promise<string | null> {
  if (move.kind === 'button') {
    const button = page.locator(`button[data-action="${move.action}"]`).first();
    const point = await controlPoint(button);
    if (!point) return null;
    const holds = (await button.getAttribute('data-behavior')) === 'hold';
    await press(page, touch, point, buttonMs ?? (holds ? HOLD_MS : TAP_MS));
    return move.action;
  }
  const pad = page.locator(`[data-stick="${move.stick}"][data-dpad]`).first();
  if (move.kind === 'stick' && (await pad.isVisible().catch(() => false))) {
    /* A d-pad has no centre to drag: hold the direction nearest the push. */
    const [x, y] = [move.dx, move.dy];
    const name = Math.abs(x) >= Math.abs(y) ? (x < 0 ? 'left' : 'right') : y < 0 ? 'up' : 'down';
    const direction = await controlPoint(pad.locator(`[data-direction="${name}"]`));
    if (!direction) return null;
    await press(page, touch, direction, holdMs);
    return `${move.stick} stick`;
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
 * The bot's hand for one run: plays each move and counts control touches by name. An action control the game hides at
 * that moment (a potion with none left, a menu) hands the move to the next declared action that is on screen. `play`
 * returns `'held'` for a stick push, which already spent its slot holding the stick.
 */
export function botHand(page: Page, frame: Frame, controls?: BotControls) {
  let session: CDPSession | undefined;
  const played: Record<string, number> = {};
  const actions = controls ? controlActions(controls) : [];
  return {
    controls,
    async play(move: BotMove, holdMs: number): Promise<'held' | undefined> {
      if (move.kind === 'key') await page.keyboard.press(move.key, { delay: 40 });
      else if (move.kind === 'tap') {
        const box = await boardBox(frame);
        await page.touchscreen.tap(box.x + move.x * box.width, box.y + move.y * box.height);
      } else {
        session ??= await page.context().newCDPSession(page);
        const tries =
          move.kind === 'stick' ? [move] : [move, ...actions.filter((action) => action.action !== move.action)];
        for (const next of tries) {
          const name = await touchControl(page, session, next, holdMs);
          if (!name) continue;
          played[name] = (played[name] ?? 0) + 1;
          return next.kind === 'stick' ? 'held' : undefined;
        }
      }
      return undefined;
    },
    /**
     * Fails a run played through on-screen controls that never reached its movement stick or never reached any action
     * (attack, block...): touching one stray control is not playing the game.
     */
    report(run: PlaytestRun): void {
      if (!controls) return;
      if (Object.keys(played).length) run.played = played;
      const missing = [
        ...(controls.stick && !played[`${controls.stick} stick`] ? [`the ${controls.stick} stick`] : []),
        ...(actions.length && !actions.some((action) => played[action.action])
          ? [`any action (${actions.map((action) => action.action).join(', ')})`]
          : []),
      ];
      if (missing.length) run.failures.push(`controls: the bot never found ${missing.join(' or ')} on screen`);
    },
  };
}

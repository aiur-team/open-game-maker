/** The four ways of playing in `gm qa inputs`: how each one presses a start step and tries a control. */
import type { CDPSession, Locator, Page } from 'playwright';
import { HOST_BUTTONS, type HostButton } from '@ogm/contracts/input';
import { hostControl, labelled } from '../src/qa/host-control';
import { isPlay, type InputCase, type InputPlan, type InputWay } from '../src/qa/input-check';
import { keyboardInputs, touchInputs, type ReachInput } from '../src/qa/reach';
import { exposeStandardPad } from '../src/qa/standard-pad';
import { FRAME } from './game-grid';
import { mouseAim, mouseTouch, PICTURE_PLACES } from './mouse-play';
import { touchControl } from './playtest-controls';

export type Touch = Pick<CDPSession, 'send'>;
type Point = { x: number; y: number };
const HOLD_MS = 500;
const PRESS_MS = 120;
const STEP_MS = 30_000;
/** How long a button that is not reachable yet is tried again: a change of control set takes a few frames. */
const SWAP_MS = 1_500;
const TEXT_BOX = 'dialog[data-gm-text-entry][open]';
/** How long a game may take to show its title again once the text box that ended a round is closed. */
const TITLE_BACK_MS = 3_000;
const PAUSED = '.platform-pause-dialog:is([aria-label="Paused"], [aria-label="Game menu"])';

/** WebKit has no touch protocol: what lies under the thumb gets the pointer events a finger makes. */
export function webkitTouch(page: Page): Touch {
  const send = (type: string, points: Point[]) =>
    page.evaluate(
      ({ type, point }) => {
        const held = window as unknown as { __qaThumb?: { target: Element; at: { x: number; y: number } } };
        if (type === 'touchStart') {
          const target = document.elementFromPoint(point!.x, point!.y);
          if (!target) return;
          held.__qaThumb = { target, at: point! };
        }
        const thumb = held.__qaThumb;
        if (!thumb) return;
        if (point) thumb.at = point;
        const name = { touchStart: 'pointerdown', touchMove: 'pointermove', touchEnd: 'pointerup' }[type]!;
        const at = { clientX: thumb.at.x, clientY: thumb.at.y, pointerId: 1, pointerType: 'touch', isPrimary: true };
        thumb.target.dispatchEvent(
          new PointerEvent(name, { ...at, bubbles: true, cancelable: true, composed: true, buttons: point ? 1 : 0 }),
        );
        if (type === 'touchEnd') delete held.__qaThumb;
      },
      { type, point: points[0] },
    );
  return {
    send: ((_method: string, params: { type: string; touchPoints: Point[] }) =>
      send(params.type, params.touchPoints)) as Touch['send'],
  };
}

/** What presses the on-screen controls in this case: a finger, or the mouse. */
export async function pointer({ way, browser }: InputCase, page: Page): Promise<Touch | undefined> {
  if (way === 'mouse') return mouseTouch(page);
  if (way !== 'touch') return undefined;
  return browser === 'webkit' ? webkitTouch(page) : page.context().newCDPSession(page);
}

/** Runs in the app before its scripts: keeps the names of the control sets the game asked for, and counts its messages. */
export function watchControlSet(): void {
  const page = window as unknown as { __qaControlSets?: string[]; __qaHeard?: number };
  const onmessage = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage')!;
  Object.defineProperty(MessagePort.prototype, 'onmessage', {
    ...onmessage,
    set(this: MessagePort, handler: ((event: MessageEvent) => unknown) | null) {
      onmessage.set!.call(
        this,
        handler &&
          function (this: MessagePort, event: MessageEvent) {
            page.__qaHeard = (page.__qaHeard ?? 0) + 1;
            try {
              const message = (typeof event.data === 'string' ? JSON.parse(event.data) : event.data) as {
                t?: string;
                payload?: { layout?: string };
              } | null;
              if (message?.t === 'host.controls') {
                const sets = (page.__qaControlSets ??= []);
                const set = message.payload?.layout ?? 'gameplay';
                if (set !== sets.at(-1)) sets.push(set);
              }
            } catch {
              // Not one of the game's messages.
            }
            return handler.call(this, event);
          },
      );
    },
  });
}

/** The control sets the game asked for one after the other since the page was opened. */
export const controlSets = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __qaControlSets?: string[] }).__qaControlSets ?? []);

/** The control set the game asked for last. One that never picks a set has `gameplay` on every screen. */
export const controlSet = async (page: Page): Promise<string> => (await controlSets(page)).at(-1) ?? 'gameplay';

const CONTROLS = 'button[data-action]:visible, [data-stick]:visible, [data-ogm-stick-zone]:visible';

/** How many messages the game has sent the app so far. */
export const heardCount = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __qaHeard?: number }).__qaHeard ?? 0);

/** What the app draws for a thumb right now, by the names of the manifest. */
export async function shownControls(page: Page): Promise<string[]> {
  const names = await page
    .locator(CONTROLS)
    .evaluateAll((controls) =>
      controls.map(
        (control) =>
          control.getAttribute('data-action') ??
          control.getAttribute('data-stick') ??
          control.getAttribute('data-ogm-stick-zone')!,
      ),
    );
  return [...new Set(names)];
}

/** The control set of play that is on the screen in full, if one is. A set without any control is none. */
export function setOnScreen(plan: InputPlan, shown: readonly string[], title: string): string | undefined {
  return Object.entries(plan.sets).find(([name, set]) => {
    if (!isPlay(name, title)) return false;
    const wanted = [set.stick, set.secondStick, ...set.buttons.map(({ action }) => action)].filter((name) => !!name);
    return wanted.length > 0 && wanted.every((name) => shown.includes(name!));
  })?.[0];
}

/** For a game that names no keys. It fails for that, but the report should say whether it can be played. */
const USUAL_KEYS = {
  ...{ KeyW: 'move.up', KeyS: 'move.down', KeyA: 'move.left', KeyD: 'move.right' },
  ...{ Space: 'space', KeyE: 'use', Enter: 'confirm' },
};
const PAD_AXES: Record<string, number[]> = {
  'stick right': [1, 0],
  'stick down': [0, 1],
  'stick left': [-1, 0],
  'stick up': [0, -1],
};
const PAD_TRIES: HostButton[] = ['south', 'right', 'down', 'left', 'up', 'west', 'north', 'r1', 'r2', 'l1', 'l2'];

/** Going back or opening a menu or a bag leaves play, so it proves no control. */
const LEAVES_PLAY = /^(back|cancel|menu|pause|quit|exit|bag|inventory|items|map)\b/iu;

/** The ways to walk by name: keys and buttons of an action, and every direction of any stick. */
export const MOVES = /^(?:move|stick)\b|(?:^|\.)(?:up|down|left|right)\b/iu;

/**
 * A control to try. `press` says whether it was there to press, and holds it at least as long as it is given. `before` runs
 * the moment before it goes down: a slow machine takes seconds to find a button, and the game plays on meanwhile.
 */
export type Try = {
  name: string;
  /** A place in the picture of a game that takes the mouse itself: a second press there may well do nothing. */
  place?: true;
  /** What has to happen before the picture is watched: a mouse that only moves may change it too. */
  ready?: () => Promise<void>;
  press: (atLeast?: number, before?: () => Promise<void>) => Promise<boolean>;
};

/** The same finger, that has `before` run once, just before it first goes down. */
function justBefore(touch: Touch, before?: () => Promise<void>): Touch {
  let ran = !before;
  const send = async (...[method, params]: Parameters<Touch['send']>) => {
    if (!ran) {
      ran = true;
      await before!();
    }
    return touch.send(method, params);
  };
  return { send: send as Touch['send'] };
}

/** One player, who has only this way of playing. */
export class InputHand {
  constructor(
    readonly way: InputWay,
    readonly page: Page,
    readonly plan: InputPlan,
    readonly touch: Touch | undefined,
    /** The controller only in the app, never in the game's frame. */
    readonly topOnly = false,
  ) {}

  /** Presses at a place of the page, as the browser delivers it: whatever covers the button gets the press instead. */
  async #press(point: Point): Promise<void> {
    const over = await this.page.evaluate(({ x, y }) => {
      const top = document.elementFromPoint(x, y);
      return !top || top.closest('iframe, [data-ogm-touch-surface], dialog')
        ? null
        : top.closest('[data-action], [data-stick], [data-ogm-stick-zone]')
          ? 'controls'
          : 'app';
    }, point);
    if (over)
      throw new Error(
        over === 'controls'
          ? 'the on-screen controls lie over it; show another control set on this screen'
          : 'something of the app lies over it',
      );
    if (this.way === 'touch') await this.page.touchscreen.tap(point.x, point.y);
    else await this.page.mouse.click(point.x, point.y, { delay: PRESS_MS });
  }

  async #middle(place: Locator): Promise<Point> {
    await place.waitFor({ state: 'visible', timeout: STEP_MS });
    await place.scrollIntoViewIfNeeded({ timeout: STEP_MS });
    const box = await place.boundingBox();
    if (!box) throw new Error('it has no place on the screen');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  #game() {
    return this.page.frameLocator(FRAME);
  }

  /** The middle of a button the game draws on its canvas, from the rectangle it gives; null while it is not shown. */
  async hitArea(name: string): Promise<Point | null> {
    const frame = await this.page.locator(FRAME).boundingBox();
    if (!frame) return null;
    const area = await this.#game()
      .locator('html')
      .evaluate((_root, name) => {
        const areas = (window as unknown as { __gmHitAreas?: Record<string, () => DOMRectInit | null> }).__gmHitAreas;
        const rect = areas?.[name]?.();
        /* A DOMRect keeps its sides on its prototype, where a spread would not find them. */
        return rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, page: innerWidth } : null;
      }, name);
    if (!area || !area.width || !area.height) return null;
    const scale = frame.width / area.page;
    return {
      x: frame.x + (area.x! + area.width / 2) * scale,
      y: frame.y + (area.y! + area.height / 2) * scale,
    };
  }

  /** Whether the thing a step presses is on the screen; undefined for a bare point, which always is. */
  async shows(step: string): Promise<boolean | undefined> {
    if (step.startsWith('@') || step.startsWith('type:')) return undefined;
    if (step.startsWith('hit:')) return (await this.hitArea(step.slice(4))) !== null;
    if (step.startsWith('host:')) return undefined;
    return labelled(this.#game(), step).filter({ visible: true }).first().isVisible();
  }

  /** Words on the game's own page that ask for a start, for a game that says it needs none. */
  async startButton(): Promise<string | undefined> {
    const asking = this.#game()
      .getByText(/^\s*(?:new game|start|start game|play|continue|begin|tap to start|press start|press any key)\s*$/iu)
      .or(this.#game().getByRole('button', { name: /^(?:new game|start|start game|play|continue|begin)$/iu }))
      .filter({ visible: true })
      .first();
    return (await asking.isVisible()) ? (await asking.textContent())?.trim() || 'a start button' : undefined;
  }

  async #hit(name: string): Promise<Point> {
    for (const end = Date.now() + STEP_MS; Date.now() < end; await this.page.waitForTimeout(250)) {
      const point = await this.hitArea(name);
      if (point) return point;
    }
    throw new Error(`the game gave no place for it (__gmHitAreas.${name})`);
  }

  async #canvasPoint(step: string): Promise<Point> {
    const [x, y] = step.slice(1).split(',').map(Number);
    if (!(x! >= 0 && x! <= 1 && y! >= 0 && y! <= 1)) throw new Error('a point is @x,y with fractions from 0 to 1');
    const canvas = this.#game().locator('canvas').filter({ visible: true }).first();
    await canvas.waitFor({ state: 'visible', timeout: STEP_MS });
    const box = (await canvas.boundingBox())!;
    return { x: box.x + x! * box.width, y: box.y + y! * box.height };
  }

  /** Types where the game asks. On touch the tap has to put the caret in a field, or a phone opens no keyboard. */
  async #type(text: string): Promise<void> {
    const box = this.page.locator(TEXT_BOX);
    const own = this.#game().getByRole('textbox').filter({ visible: true }).first();
    let app: boolean;
    const keys = this.way === 'mouse' || this.way === 'keyboard';
    for (const end = Date.now() + (keys ? STEP_MS / 3 : STEP_MS); ; await this.page.waitForTimeout(200)) {
      app = await box.isVisible();
      if (app || (await own.isVisible())) break;
      if (Date.now() < end) continue;
      if (!keys) throw new Error('the game asked for no text');
      /* A game may read the keys itself where there is a keyboard. What comes next shows whether it did. */
      return this.page.keyboard.type(text, { delay: 40 });
    }
    if (this.way === 'controller') {
      if (!app) throw new Error('a controller cannot type in a field of the game; ask with host.textEntry');
      /* The first press brings the letters, the second takes one. */
      for (let press = 0; press < 2; press += 1) await this.pad(['south']);
      return;
    }
    const field = app ? box.locator('input') : own;
    if (this.way !== 'keyboard') await this.#press(await this.#middle(field));
    const focused = await field.evaluate((input) => input.ownerDocument.activeElement === input);
    if (!focused)
      throw new Error(this.way === 'touch' ? 'the tap opened no on-screen keyboard' : 'the field has no focus');
    await this.page.keyboard.type(text, { delay: 40 });
    if (!(await field.inputValue()).includes(text)) throw new Error('the typed text did not arrive');
  }

  async pad(buttons: readonly HostButton[], axes: readonly number[] = [], ms = PRESS_MS): Promise<void> {
    /* Chrome shows the same controller to the app and to the game's frame, and the SDK drops what comes twice. */
    const show = (state: { buttons: number[]; axes: readonly number[] }) =>
      Promise.all(
        this.page
          .frames()
          .map((frame) =>
            frame.evaluate(exposeStandardPad, { ...state, topOnly: this.topOnly }).catch(() => undefined),
          ),
      );
    await show({ buttons: buttons.map((name) => HOST_BUTTONS.indexOf(name)), axes });
    await this.page.waitForTimeout(ms);
    await show({ buttons: [], axes: [] });
    await this.page.waitForTimeout(PRESS_MS);
  }

  /** Takes one step of the declared start, or of the way from there into play. */
  /** `patience`: how long an on-screen button may take to show. */
  async step(step: string, patience = STEP_MS): Promise<void> {
    if (step.startsWith('type:')) return this.#type(step.slice(5));
    if (this.way === 'keyboard') return this.page.keyboard.press(step, { delay: PRESS_MS });
    if (this.way === 'controller') return this.pad([step as HostButton]);
    if (step === 'host:done' && this.way === 'mouse' && !(await this.page.locator(TEXT_BOX).isVisible())) return;
    if (step === 'host:done') return this.#press(await this.#middle(hostControl(this.page, step)!));
    if (step.startsWith('host:')) return this.#hostAction(step.slice(5), patience);
    if (step.startsWith('hit:')) return this.#press(await this.#hit(step.slice(4)));
    if (step.startsWith('@')) return this.#press(await this.#canvasPoint(step));
    return this.#press(await this.#middle(labelled(this.#game(), step).filter({ visible: true }).first()));
  }

  /** `host:<action>`: its on-screen button for a finger, its key for whoever sits at a computer. */
  async #hostAction(action: string, patience: number): Promise<void> {
    if (this.way === 'mouse') {
      const key = Object.entries(this.plan.bindings).find(([, bound]) => bound === action)?.[0];
      if (!key) throw new Error(`no key is bound to ${action}`);
      return this.page.keyboard.press(key, { delay: PRESS_MS });
    }
    const button = this.page.locator(`button[data-action=${JSON.stringify(action)}]:visible`).first();
    await button.waitFor({ state: 'visible', timeout: patience });
    /* The game may be changing its control set this moment, as a card closes: a finger then taps again. */
    for (const end = Date.now() + SWAP_MS; ; await this.page.waitForTimeout(100)) {
      if (await touchControl(this.page, this.touch!, { kind: 'button', action }, HOLD_MS)) return;
      if (Date.now() >= end) throw new Error('its on-screen button is covered or off');
    }
  }

  /** The controls of play the hand leaves alone, by name: none of them was tried, so none of their screens was. */
  skipped(): string[] {
    if (this.way === 'controller' || (this.way === 'mouse' && this.plan.ownMouse)) return [];
    const names =
      this.way !== 'keyboard'
        ? touchInputs(Object.values(this.plan.sets)).map(({ name }) => name)
        : this.#keys().map(({ name }) => name);
    return [...new Set(names.filter((name) => LEAVES_PLAY.test(name)))];
  }

  /** Whether the app's own text box is open: a game asks with it at the end of a round, as for a name. */
  textBox(): Promise<boolean> {
    return this.page.locator(TEXT_BOX).isVisible();
  }

  /** Whether the app's own text box or menu takes the presses instead of the game. */
  covered(): Promise<boolean> {
    return this.page.locator(`${TEXT_BOX}, ${PAUSED}`).first().isVisible();
  }

  /**
   * A round may end in the app's own text box, as for a name. Closed as a player would close it, the game may go back to
   * its title, much quicker than opening it again. False when it was closed and the title did not come back.
   */
  async titleAfterBox(start: string): Promise<boolean> {
    if (!(await this.textBox()) || !(await this.uncover())) return true;
    for (const end = Date.now() + TITLE_BACK_MS; Date.now() < end; await this.page.waitForTimeout(250))
      if ((await this.shows(start)) === true) return true;
    return false;
  }

  /** Closes the app's own text box or menu; false when neither was open. */
  async uncover(): Promise<boolean> {
    if (!(await this.covered())) return false;
    await this.page.keyboard.press('Escape');
    return true;
  }

  /** At a computer a game may take a name from the keys itself, where the keys of its buttons only type: Enter ends it. */
  async enterName(): Promise<void> {
    if (this.way === 'mouse' || this.way === 'keyboard') await this.page.keyboard.press('Enter', { delay: PRESS_MS });
  }

  /** Presses that may close what one of play opened: a way back, the same control again, or a confirmation. */
  closers(opened: string): (() => Promise<boolean>)[] {
    const app = () => this.uncover();
    if (this.way === 'keyboard') {
      const inputs = this.#keys();
      const same = inputs.filter(({ name }) => name === opened);
      const keys = [...inputs.filter(({ name }) => /^(?:back|cancel|close)\b/iu.test(name)), ...same]
        .concat(inputs.filter(({ name }) => /^confirm\b/iu.test(name)))
        .map(({ move }) => (move.kind === 'key' ? move.key : ''));
      return [
        app,
        ...[...new Set([...keys, 'Escape'])].map((key) => () => this.page.keyboard.press(key).then(() => true)),
      ];
    }
    if (this.way === 'controller') {
      const same = HOST_BUTTONS.filter((name) => name === opened);
      const buttons = new Set<HostButton>(['east', ...same, 'start', 'south']);
      return [app, ...[...buttons].map((button) => () => this.pad([button]).then(() => true))];
    }
    return [
      app,
      ...[...new Set(['back', 'cancel', 'close', opened])].map((action) => async () => {
        const button = this.page.locator(`button[data-action=${JSON.stringify(action)}]:visible`);
        if (!(await button.count())) return false;
        return (await touchControl(this.page, this.touch!, { kind: 'button', action }, HOLD_MS)) !== null;
      }),
    ];
  }

  #keys(): ReachInput[] {
    return keyboardInputs(Object.keys(this.plan.bindings).length ? this.plan.bindings : USUAL_KEYS);
  }

  /** The app shows its controls to a mouse from a press in the picture on, and hides them on a key. */
  async showControls(): Promise<void> {
    if (this.way !== 'mouse' || this.plan.ownMouse || (await shownControls(this.page)).length) return;
    await this.#press(await this.#inPicture(0.5, 0.5));
    await this.page.waitForTimeout(PRESS_MS);
  }

  async #inPicture(x: number, y: number): Promise<Point> {
    const box = await this.page.locator(FRAME).boundingBox();
    if (!box) throw new Error('the game has no place on the screen');
    return { x: box.x + x * box.width, y: box.y + y * box.height };
  }

  /** The controls to try in play, one after the other, each held at least so long. */
  tries(holdMs = HOLD_MS): Try[] {
    const hold = (atLeast = 0) => Math.max(holdMs, atLeast);
    if (this.way === 'mouse' && this.plan.ownMouse)
      return PICTURE_PLACES.map(({ name, x, y }) => ({
        name: `the mouse held at the ${name} of the picture`,
        place: true as const,
        ready: async () => {
          const point = await this.#inPicture(x, y);
          await this.page.mouse.move(point.x, point.y);
        },
        press: async (atLeast, before) => {
          const point = await this.#inPicture(x, y);
          await before?.();
          await this.page.mouse.click(point.x, point.y, { delay: hold(atLeast) });
          return true;
        },
      }));
    if (this.way === 'controller')
      return [
        ...Object.entries(PAD_AXES).map(([name, axes]) => ({
          name,
          press: async (atLeast?: number, before?: () => Promise<void>) => {
            await before?.();
            await this.pad([], axes, hold(atLeast));
            return true;
          },
        })),
        ...PAD_TRIES.map((button) => ({
          name: button,
          press: async (atLeast?: number, before?: () => Promise<void>) => {
            await before?.();
            await this.pad([button], [], hold(atLeast));
            return true;
          },
        })),
      ];
    const inputs: ReachInput[] =
      this.way !== 'keyboard'
        ? touchInputs(Object.values(this.plan.sets)).filter(({ move }) => move.kind !== 'tap')
        : this.#keys();
    return inputs
      .filter(({ name }) => !LEAVES_PLAY.test(name))
      .map(({ name, move }) => ({
        name,
        ready: async () => {
          if (this.way !== 'mouse' || move.kind === 'key' || move.kind === 'tap') return;
          await this.showControls();
          await touchControl(this.page, mouseAim(this.page), move, 0, 0);
        },
        press: async (atLeast, before) => {
          if (move.kind === 'key') {
            await before?.();
            await this.page.keyboard.press(move.key, { delay: hold(atLeast) });
          } else if (move.kind !== 'tap') {
            const buttonMs = this.way === 'mouse' ? hold(atLeast) : undefined;
            return (
              (await touchControl(this.page, justBefore(this.touch!, before), move, hold(atLeast), buttonMs)) !== null
            );
          }
          return true;
        },
      }));
  }
}

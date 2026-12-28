import type { ActionFrame, ActionValue } from '@ogm/contracts/input';

import type { MiniCanvas } from '../mini/index.js';
import { createCanvasRenderer } from './canvas.js';
import { createDomItemsRenderer, createDomRenderer, installDomFocusStyle } from './dom.js';
import {
  hasMenuControlInputs,
  menuInputHeld,
  onMenuFrame,
  onMenuInputHold,
  setBackScreen,
  type ActionKinds,
  type MenuBindings,
} from './host-frames.js';
import { nearest, step, type MenuDirection } from './navigate.js';
import type { MenuRenderer } from './renderer.js';

export type { MenuDirection } from './navigate.js';

interface MenuScreenOptions {
  /** B, Escape and the host Back: leave this menu. Without it the host Back reloads the game at its root screen. */
  onBack?: () => void;
  /** The title, main menu or a choice inside live play: no host Back, which would otherwise end the run. */
  rootScreen?: boolean;
  /**
   * A choice screen (a character select): left and right step through every item in order, wrapping; every move taps
   * the item it reaches and a tap moves focus there; confirm calls `onConfirm` instead of tapping (#3423). Every
   * control under `root` is a choice, so keep Back or Start outside it, and make a tap only preview, never start.
   */
  choice?: { onConfirm: () => void };
}

export interface MenuOptions extends MenuScreenOptions {
  /** The menu's container; its visible buttons, links, fields and `[data-gm-menu-item]` elements are navigable. */
  root: HTMLElement;
  /** Focused first. Defaults to `[data-gm-primary]` inside the root, else the first item. */
  initial?: HTMLElement | null;
  getGamepads?: () => readonly (Gamepad | null)[];
}

export interface MenuItem {
  readonly label: string;
  readonly onSelect: () => void;
  /** Focused first, if enabled. */
  readonly primary?: boolean;
  readonly disabled?: boolean;
}

export interface DeclarativeMenuOptions extends MenuScreenOptions {
  /** A DOM container or a host canvas reserved for the menu. Open canvas menus with the default transform and a registered bitmap font on Mini. */
  root: HTMLElement | MiniCanvas;
  /** Ordered, distinct item objects with single-line labels. Labels and disabled flags are captured when the menu opens. */
  items: readonly MenuItem[];
  title?: string;
}

export interface Menu<Item = HTMLElement> {
  readonly focused: Item | undefined;
  focus(item: Item): void;
  dispose(): void;
}

const STICK_THRESHOLD = 0.5;
// The host's default pad layout gives declared buttons a, x, b, ... in order; the overlay draws them in that order too.
const CONFIRM_BUTTON = 0;
const BACK_BUTTON = 2;
const PAD_DIRECTIONS = { up: 12, down: 13, left: 14, right: 15 } as const;
const PAD_BUTTONS = {
  south: 0,
  east: 1,
  west: 2,
  north: 3,
  l1: 4,
  r1: 5,
  l2: 6,
  r2: 7,
  select: 8,
  start: 9,
  l3: 10,
  r3: 11,
  ...PAD_DIRECTIONS,
  menu: 16,
} as const;
// Older host frames name the same physical buttons by their Xbox labels.
const LEGACY_PAD_BUTTONS = new Map([
  ['a', 'south'],
  ['b', 'east'],
  ['x', 'west'],
  ['y', 'north'],
  ['lb', 'l1'],
  ['rb', 'r1'],
  ['lt', 'l2'],
  ['rt', 'r2'],
]);

type Edge = { confirm: boolean; back: boolean; direction: MenuDirection | null };
type MenuPress = 'confirm' | 'back' | MenuDirection;
type PhysicalPress = true | MenuDirection;

type ScreenOptions = MenuScreenOptions & Pick<MenuOptions, 'getGamepads'>;

interface MenuLayer {
  readonly options: ScreenOptions;
  readonly dom: boolean;
  show(): void;
  hide(): void;
  move(direction: MenuDirection): void;
  confirm(): void;
  back(): void;
}

class MenuImpl<Item> implements Menu<Item>, MenuLayer {
  current: Item | undefined;
  /** Where the focused choice sat, so a game that re-renders its roster keeps the player's place. */
  private at = -1;

  constructor(
    readonly options: ScreenOptions,
    readonly renderer: MenuRenderer<Item>,
    readonly initial?: Item | null,
  ) {}

  get dom(): boolean {
    return this.renderer.dom;
  }

  get focused(): Item | undefined {
    return this.current;
  }

  focus(item: Item): void {
    if (this.renderer.canFocus?.(item) === false) return;
    this.select(item);
  }

  syncNativeFocus(item: Item): void {
    if (stack.at(-1) === this && this.current !== item) this.select(item);
  }

  private select(item: Item): void {
    const previous = this.current;
    this.current = item;
    if (this.options.choice) this.at = this.renderer.items().indexOf(item);
    if (stack.at(-1) !== this) return;
    if (previous !== undefined && previous !== item) this.renderer.hide?.(previous);
    this.renderer.show(item);
  }

  /** The focused item, re-picked when the game removed or hid it. */
  active(): Item | undefined {
    const items = this.renderer.items();
    if (this.current !== undefined && items.includes(this.current)) return this.current;
    const kept = this.options.choice ? items[this.at] : undefined;
    const initial = [kept, this.initial, this.renderer.primary(items)].find(
      (item) => item != null && items.includes(item),
    );
    const next = initial ?? items[0];
    if (next !== undefined) this.select(next);
    return next;
  }

  move(direction: MenuDirection): void {
    const from = this.active();
    if (from === undefined) return;
    const items = this.renderer.items();
    const next =
      (this.options.choice ? step(from, items, direction) : undefined) ??
      nearest(from, items, direction, this.renderer);
    if (next === undefined || next === from) return;
    this.select(next);
    if (this.options.choice) this.renderer.activate(next);
  }

  confirm(): void {
    if (this.options.choice) return this.options.choice.onConfirm();
    const item = this.active();
    if (item !== undefined) this.renderer.activate(item);
  }

  back(): void {
    this.options.onBack?.();
  }

  show(): void {
    this.renderer.setVisible?.(true);
    if (this.current !== undefined) this.renderer.show(this.current);
    else if (this.active() === undefined) this.renderer.show(undefined);
  }

  hide(): void {
    if (this.current !== undefined) this.renderer.hide?.(this.current);
    this.renderer.setVisible?.(false);
  }

  dispose(): void {
    const index = stack.indexOf(this);
    if (index < 0) return;
    const visible = index === stack.length - 1;
    if (visible) this.hide();
    stack.splice(index, 1);
    this.renderer.dispose?.();
    if (visible) {
      syncDomInput(this);
      stack.at(-1)?.show();
    }
    reportBackScreen();
  }
}

/** A touch set's ← and → buttons move focus like the stick; with both held, the one already held keeps effect. */
function arrowOf(frame: ActionFrame, { left, right }: MenuBindings, held?: MenuDirection | null): MenuDirection | null {
  const l = pressed(frame.actions[left ?? '']);
  const r = pressed(frame.actions[right ?? '']);
  return l && r ? (held === 'left' || held === 'right' ? held : null) : l ? 'left' : r ? 'right' : null;
}

function directionOf(x: number, y: number): MenuDirection | null {
  if (Math.max(Math.abs(x), Math.abs(y)) < STICK_THRESHOLD) return null;
  // Host sticks and pads report y growing downward.
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? 'right' : 'left';
  return y > 0 ? 'down' : 'up';
}

const stack: MenuLayer[] = [];

function reportBackScreen(): void {
  const options = stack.at(-1)?.options;
  setBackScreen(options && !options.rootScreen ? options : undefined);
}
const edges = new Map<string, Edge>();
let cleanup: (() => void) | undefined;
const heldDomPads = new Map<
  number,
  { pressedAt: number; presses: Map<string, { press: PhysicalPress; releasedAt?: number }> }
>();

function unmappedMenuPress(binding: string, press: PhysicalPress): MenuPress | undefined {
  if (binding === 'south') return 'confirm';
  if (binding === 'east') return 'back';
  if (press !== true && (binding === 'dpad' || binding === 'leftStick')) return press;
  return undefined;
}

function holdsPress(edge: Edge, press: MenuPress): boolean {
  return press === 'confirm' || press === 'back' ? edge[press] : edge.direction === press;
}

/**
 * Record one sampled state from a controller and act on what changed since its last sample. Held state is recorded
 * with no menu open too, so a button still held from gameplay or from the press that closed the last menu does not
 * press the next one.
 */
function apply(key: string, next: Edge, act: boolean, ignore?: (press: MenuPress) => boolean): MenuPress | undefined {
  const previous = edges.get(key) ?? { confirm: false, back: false, direction: null };
  edges.set(key, next);
  const menu = stack.at(-1);
  if (!menu || !act || menuInputHeld()) return;
  // One action per sample: a press may close this menu or open another, which must not take the rest.
  let press: MenuPress | undefined;
  if (next.confirm && !previous.confirm && !ignore?.('confirm')) press = 'confirm';
  else if (next.back && !previous.back && !ignore?.('back')) press = 'back';
  else if (next.direction && next.direction !== previous.direction && !ignore?.(next.direction)) press = next.direction;
  if (!press) return;
  if (press === 'confirm') menu.confirm();
  else if (press === 'back') menu.back();
  else menu.move(press);
  return press;
}

function pressed(value: ActionValue | undefined): boolean {
  return value === true || (typeof value === 'number' && value > STICK_THRESHOLD);
}

function onHostFrame(frame: ActionFrame, kinds: ActionKinds, act: boolean, bindings?: MenuBindings): void {
  if (frame.source !== 'touch' && frame.source !== 'gamepad') return;
  const browserGamepad = frame.source === 'gamepad' && cleanup && document.hasFocus();
  // A focused frame that sees a pad reads it directly; the host's copy of the same press would land twice.
  if (browserGamepad && browserPadConnected && (stack.at(-1)?.dom || !hasMenuControlInputs())) act = false;
  const buttons = Object.keys(kinds).filter((action) => kinds[action] === 'button');
  const stick = bindings ? bindings.stick : Object.keys(kinds).find((action) => kinds[action] === 'stick');
  const confirm = bindings ? bindings.confirm : buttons[CONFIRM_BUTTON];
  const back = bindings ? bindings.back : buttons[BACK_BUTTON];
  const vector = stick ? frame.actions[stick] : undefined;
  const key = `${frame.source}:${frame.playerIndex}`;
  const edge = {
    confirm: pressed(frame.actions[confirm ?? '']),
    back: pressed(frame.actions[back ?? '']),
    direction:
      (frame.source === 'touch' && bindings && arrowOf(frame, bindings, edges.get(key)?.direction)) ||
      (typeof vector === 'object' ? directionOf(vector.x, vector.y) : null),
  };
  const gamepad = frame.browserGamepad;
  const deviceIndex = frame.source === 'gamepad' ? (gamepad?.deviceIndex ?? [...heldDomPads.keys()].at(-1)) : undefined;
  const held = deviceIndex === undefined ? undefined : heldDomPads.get(deviceIndex);
  if (!held || deviceIndex === undefined) {
    apply(key, edge, act);
    return;
  }

  const sampledAt = gamepad?.sampledAt;
  if (sampledAt !== undefined && sampledAt < held.pressedAt) {
    apply(key, edge, false);
    return;
  }

  const bindingForAction = (action: string) => {
    const binding = gamepad?.bindings[action];
    return binding === undefined ? undefined : (LEGACY_PAD_BUTTONS.get(binding) ?? binding);
  };
  // The host folds D-pad motion into its left stick when no action maps the D-pad explicitly.
  const compositeDpad = gamepad && !Object.values(gamepad.bindings).includes('dpad');
  const isCompositeStick = (action: string) =>
    compositeDpad && kinds[action] === 'stick' && bindingForAction(action) === 'leftStick';
  const usesBinding = (action: string, binding: string) =>
    bindingForAction(action) === binding || (binding === 'dpad' && isCompositeStick(action));
  if (!frame.cancelPending) {
    const previous = edges.get(key);
    const actions = Object.entries(frame.actions);
    for (const [binding, { press, releasedAt }] of held.presses) {
      // A matching host sample can arrive after the raw reader saw the release.
      if (releasedAt !== undefined && (sampledAt === undefined || sampledAt >= releasedAt)) {
        held.presses.delete(binding);
        if (previous && gamepad && sampledAt !== undefined) {
          if (confirm && usesBinding(confirm, binding)) previous.confirm = false;
          if (back && usesBinding(back, binding)) previous.back = false;
          if (stick && usesBinding(stick, binding)) previous.direction = null;
        }
        continue;
      }
      if (sampledAt === undefined && browserGamepad) continue;
      if (gamepad) {
        const matches = actions.filter(([action]) => usesBinding(action, binding));
        // A frame from another layout can omit this binding while it is still held.
        if (
          matches.length &&
          !matches.some(([action, value]) => {
            if (typeof value !== 'object') return pressed(value);
            const direction = directionOf(value.x, value.y);
            // An active composite sample can still hide another held direction.
            return isCompositeStick(action) ? direction !== null : direction === press;
          })
        )
          held.presses.delete(binding);
      } else {
        const fallback = unmappedMenuPress(binding, press);
        if (fallback && !holdsPress(edge, fallback)) held.presses.delete(binding);
      }
    }
    if (!held.presses.size) heldDomPads.delete(deviceIndex);
  }

  apply(key, edge, act, (press) => {
    if (!gamepad)
      return [...held.presses].some(([binding, state]) => unmappedMenuPress(binding, state.press) === press);
    const action = press === 'confirm' ? confirm : press === 'back' ? back : stick;
    return (
      action !== undefined &&
      [...held.presses].some(
        ([binding, state]) => usesBinding(action, binding) && (state.press === true || state.press === press),
      )
    );
  });
}

onMenuFrame(onHostFrame);

let padsFocused = false;
let browserPadConnected = false;
const readBrowserGamepads = (): readonly (Gamepad | null)[] => navigator.getGamepads?.() ?? [];
let getGamepads = readBrowserGamepads;
const hostPadHeld = () =>
  [...edges].some(([key, edge]) => key.startsWith('gamepad:') && (edge.confirm || edge.back || edge.direction));

function pollPads(act: boolean): void {
  let index = stack.length - 1;
  while (index >= 0 && !stack[index]?.dom) index--;
  const browserLayer = stack[index];
  if (browserLayer) getGamepads = browserLayer.options.getGamepads ?? readBrowserGamepads;
  const focused = document.hasFocus() && !menuInputHeld();
  // Pads are unreadable without focus; the first read after gaining it only notes what is already held.
  if (!padsFocused) act = false;
  padsFocused = focused;
  const pads = focused ? getGamepads() : [];
  // The menu may have already received the host copy before the pad became directly readable.
  if (!browserPadConnected && (!stack.at(-1)?.dom || hostPadHeld())) act = false;
  browserPadConnected = pads.some((pad) => pad?.connected);
  const sampledAt = performance.timeOrigin + performance.now();
  if (focused) {
    for (const [deviceIndex, held] of heldDomPads) {
      if (pads.some((pad) => pad?.connected && pad.index === deviceIndex)) continue;
      for (const state of held.presses.values()) state.releasedAt ??= sampledAt;
    }
  }
  const hosted = hasMenuControlInputs();
  for (const pad of pads) {
    const menu = stack.at(-1);
    if (!menu) break;
    if (!pad?.connected) continue;
    const button = (index: number) => pad.buttons[index]?.pressed ?? false;
    const dpadX = Number(button(PAD_DIRECTIONS.right)) - Number(button(PAD_DIRECTIONS.left));
    const dpadY = Number(button(PAD_DIRECTIONS.down)) - Number(button(PAD_DIRECTIONS.up));
    const edge = {
      confirm: button(PAD_BUTTONS.south),
      back: button(PAD_BUTTONS.east),
      direction: directionOf(dpadX || (pad.axes[0] ?? 0), dpadY || (pad.axes[1] ?? 0)),
    };
    const held = heldDomPads.get(pad.index);
    const press = apply(`pad:${pad.index}`, edge, act && (menu.dom || !hosted));
    const actedOnDom = press && hosted && menu.dom;
    if (!held && !actedOnDom) continue;
    const presses = new Map<string, PhysicalPress>();
    const dpad = directionOf(dpadX, dpadY);
    const leftStick = directionOf(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    const rightStick = directionOf(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    const faceDiamond = directionOf(
      Number(button(PAD_BUTTONS.east)) - Number(button(PAD_BUTTONS.west)),
      Number(button(PAD_BUTTONS.south)) - Number(button(PAD_BUTTONS.north)),
    );
    for (const [binding, index] of Object.entries(PAD_BUTTONS)) {
      if (button(index)) presses.set(binding, true);
    }
    if (dpad) presses.set('dpad', dpad);
    if (leftStick) presses.set('leftStick', leftStick);
    if (rightStick) presses.set('rightStick', rightStick);
    if (faceDiamond) presses.set('faceDiamond', faceDiamond);
    if (actedOnDom) {
      // The callback can open Canvas later, even after disposing the last DOM menu.
      // Keep the newest device last for host frames without device metadata.
      heldDomPads.delete(pad.index);
      heldDomPads.set(pad.index, {
        pressedAt: sampledAt,
        presses: new Map([...presses].map(([binding, press]) => [binding, { press }])),
      });
    } else if (held && held === heldDomPads.get(pad.index)) {
      for (const [binding, state] of held.presses) {
        if (presses.get(binding) !== state.press) state.releasedAt ??= sampledAt;
      }
    }
  }
}

const KEY_DIRECTIONS: Record<string, MenuDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};
const directionKeysDown = new Set<string>();
const resetInputFocus = () => {
  directionKeysDown.clear();
  padsFocused = false;
};

function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

function onKeyDown(event: KeyboardEvent): void {
  const menu = stack.at(-1);
  if (!menu) return;
  const confirm = event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Space';
  const direction = KEY_DIRECTIONS[event.code];
  if (menuInputHeld()) {
    if (confirm || direction || event.code === 'Escape') event.preventDefault();
    return;
  }
  if (event.code === 'Escape') {
    if (!menu.dom || !menu.options.onBack) return;
    event.preventDefault();
    if (!event.repeat) menu.back();
    return;
  }
  if (typing(event.target)) return;
  if (direction && menu.dom) {
    event.preventDefault();
    if (event.repeat && !directionKeysDown.has(event.code)) return;
    directionKeysDown.add(event.code);
    menu.move(direction);
  } else if (confirm) {
    // Stop the native click, including on a legacy DOM button still focused under a Canvas menu.
    event.preventDefault();
    if (menu.dom && !event.repeat) menu.confirm();
  }
}

function onKeyUp(event: KeyboardEvent): void {
  directionKeysDown.delete(event.code);
  if (stack.length && event.code === 'Space' && !typing(event.target)) event.preventDefault();
}

function installDomInput(): void {
  installDomFocusStyle();
  window.addEventListener('blur', resetInputFocus);
  const stopInputHold = onMenuInputHold(resetInputFocus);
  // Pads are only read while a menu is open: take their held state first, so a held A does not press this menu.
  padsFocused = false;
  pollPads(false);
  let running = true;
  const loop = () => {
    if (!running) return;
    // Scheduled before polling: a press can close the last menu, and this loop, from inside pollPads.
    handle = requestAnimationFrame(loop);
    pollPads(true);
  };
  let handle = requestAnimationFrame(loop);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  cleanup = () => {
    running = false;
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('blur', resetInputFocus);
    stopInputHold();
    resetInputFocus();
    cancelAnimationFrame(handle);
    getGamepads = readBrowserGamepads;
    browserPadConnected = false;
  };
}

function syncDomInput(previous: MenuLayer | undefined): void {
  // Once a browser menu starts polling, keep the same input source through the whole stack.
  if (!stack.length) {
    cleanup?.();
    cleanup = undefined;
  } else if (stack.at(-1)?.dom) {
    if (!cleanup) installDomInput();
    // The host press that revealed this DOM menu may still be waiting for a direct sample.
    else if (previous && !previous.dom && hasMenuControlInputs()) pollPads(false);
  }
}

function open<Item>(menu: MenuImpl<Item>): Menu<Item> {
  const previous = stack.at(-1);
  previous?.hide();
  stack.push(menu);
  try {
    syncDomInput(previous);
    menu.show();
  } catch (error) {
    menu.dispose();
    throw error;
  }
  reportBackScreen();
  return menu;
}

/** Create a menu from one action list on a DOM container or a Mini canvas. */
export function createMenu(options: DeclarativeMenuOptions): Menu<MenuItem>;
/** Make existing DOM controls playable with the on-screen controller, keyboard and gamepad. */
export function createMenu(options: MenuOptions): Menu;
export function createMenu(options: DeclarativeMenuOptions | MenuOptions): Menu<MenuItem> | Menu {
  if ('items' in options) {
    const { root, title } = options;
    const items = [...options.items];
    if (new Set(items).size !== items.length) throw new TypeError('createMenu requires unique item objects');
    if ('getContext' in root) return open(new MenuImpl(options, createCanvasRenderer(root, items, title)));
    const renderer = createDomItemsRenderer(root, items, (item) => menu.syncNativeFocus(item), title);
    const menu = new MenuImpl(options, renderer);
    return open(menu);
  }
  const follow = options.choice ? (element: HTMLElement) => menu.focus(element) : undefined;
  const renderer = createDomRenderer(options.root, () => stack.at(-1)?.dom === false, follow);
  const menu = new MenuImpl(options, renderer, options.initial);
  return open(menu);
}

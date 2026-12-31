import type { GameManifest } from '@ogm/contracts/game';
import type { ActionFrame, ControlsLayout, TouchIcon } from '@ogm/contracts/input';
import { actionIcon, TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';

export type ActionKinds = GameManifest['inputs']['actions'];
export type MenuBindings = { stick?: string; confirm?: string; back?: string; left?: string; right?: string };
type Listener = (frame: ActionFrame, kinds: ActionKinds, act: boolean, bindings?: MenuBindings) => void;

// boot feeds every host input frame here; `act` is false while the game is paused under the host's own dialog.
let kinds: ActionKinds = {};
let inputs: GameManifest['inputs'] | undefined;
let bindings: MenuBindings | undefined;
let layoutName: ControlsLayout = 'gameplay';
const listeners = new Set<Listener>();
const inputHolds = new Set<symbol>();
const inputHoldListeners = new Set<() => void>();

export function holdMenuInput(): () => void {
  const hold = Symbol();
  inputHolds.add(hold);
  for (const listener of inputHoldListeners) listener();
  return () => inputHolds.delete(hold);
}

export function menuInputHeld(): boolean {
  return inputHolds.size > 0;
}

export function onMenuInputHold(listener: () => void): () => void {
  inputHoldListeners.add(listener);
  return () => inputHoldListeners.delete(listener);
}

export function setMenuActionKinds(next: ActionKinds): void {
  kinds = { ...next };
  inputs = undefined;
  bindings = undefined;
}

export function setMenuControlInputs(next: GameManifest['inputs']): void {
  inputs = next;
  kinds = { ...next.actions };
  setMenuControlLayout('gameplay');
}

/** The booted game's buttons that count once per wait (`inputs.oncePerWait`). */
export function oncePerWaitActions(): readonly string[] | undefined {
  return inputs?.oncePerWait;
}

export function hasMenuControlInputs(): boolean {
  return inputs !== undefined;
}

export function setMenuControlLayout(layout: ControlsLayout): void {
  layoutName = layout;
  const sets = inputs?.controls;
  const set = sets && Object.hasOwn(sets, layout) ? sets[layout] : undefined;
  if (!set) {
    bindings = sets ? {} : undefined;
    return;
  }
  const icon = (name: string) => set.buttons.find((button) => button.icon === name)?.action;
  const back = icon('back');
  const left = icon('left');
  const right = icon('right');
  const free = (action: string) => action !== back && action !== left && action !== right;
  const confirm =
    set.buttons.find((button) => button.icon === 'confirm' && free(button.action))?.action ??
    set.buttons.find((button) => button.icon !== 'back' && free(button.action))?.action;
  bindings = { stick: set.stick, confirm, back, left, right };
}

export function deliverMenuFrame(frame: ActionFrame, act = true): void {
  for (const listener of listeners) listener(frame, kinds, act, bindings);
}

export function onMenuFrame(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The icon the host overlay draws for an action: the current set's button, then any set's, then the manifest's map. */
export function controlGlyph(action: string): { icon: TouchIcon; svg: string } {
  const sets = inputs?.controls ?? {};
  const current = Object.hasOwn(sets, layoutName) ? [sets[layoutName]!] : [];
  const icon =
    [...current, ...Object.values(sets)].flatMap((set) => set.buttons).find((button) => button.action === action)
      ?.icon ?? actionIcon(action, inputs?.icons);
  return { icon, svg: TOUCH_ICON_SVG[icon] };
}

/** The newest open menu, unless it is the game's root screen: what the host Back must cover by default. */
export type BackScreen = { onBack?: () => void };
let backScreen: BackScreen | undefined;
const backScreenListeners = new Set<() => void>();

export function setBackScreen(next: BackScreen | undefined): void {
  if (next === backScreen) return;
  backScreen = next;
  for (const listener of backScreenListeners) listener();
}

export function currentBackScreen(): BackScreen | undefined {
  return backScreen;
}

export function onBackScreen(listener: () => void): () => void {
  backScreenListeners.add(listener);
  return () => backScreenListeners.delete(listener);
}

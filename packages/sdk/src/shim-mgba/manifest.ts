import type { ControlSet, GameManifest } from '@ogm/contracts';

import type { RuntimeInputOptions } from '../core/runtime.js';

/** The GBA keypad as OGM actions: ten buttons plus a stick the shim folds into the eight-way pad. */
export const GBA_ACTIONS = {
  a: 'button',
  b: 'button',
  l: 'button',
  r: 'button',
  start: 'button',
  select: 'button',
  up: 'button',
  down: 'button',
  left: 'button',
  right: 'button',
  move: 'stick',
} as const satisfies GameManifest['inputs']['actions'];

/**
 * The keyboard map: arrows, X/Z for A/B, A/S for L/R, Enter for A (confirm), Backspace for SELECT. START has no key:
 * Esc alone opens the OGM menu, and closing that menu passes START to the game.
 */
export const GBA_CONTROL_BINDINGS: Record<string, string> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyX: 'a',
  KeyZ: 'b',
  KeyA: 'l',
  KeyS: 'r',
  Enter: 'a',
  Backspace: 'select',
};

/** Menus on any ROM: the d-pad with confirm on A and back on B. */
export const GBA_MENU_CONTROLS: ControlSet = {
  layout: 'dpad',
  stick: 'move',
  buttons: [
    { action: 'a', icon: 'confirm', label: 'Confirm', behavior: 'tap' },
    { action: 'b', icon: 'back', label: 'Back', behavior: 'tap' },
  ],
};

/** A ROM that names no gameplay set gets the pad with plain A and B icon buttons. */
export const GBA_GAMEPLAY_CONTROLS: ControlSet = {
  layout: 'dpad',
  stick: 'move',
  buttons: [
    { action: 'a', icon: 'action', label: 'A', behavior: 'tap' },
    { action: 'b', icon: 'back', label: 'B', behavior: 'tap' },
  ],
};

/**
 * Fill a GBA game's manifest with the keypad: the actions, the default keyboard map, and `gameplay` and `menu`
 * control sets. What the game already declares wins, so a game only writes the parts that differ (its own button
 * labels and icons, a rebinding).
 */
export function withGbaKeypad(manifest: GameManifest): GameManifest {
  const { inputs } = manifest;
  return {
    ...manifest,
    inputs: {
      ...inputs,
      actions: { ...GBA_ACTIONS, ...inputs.actions },
      controls: { gameplay: GBA_GAMEPLAY_CONTROLS, menu: GBA_MENU_CONTROLS, ...inputs.controls },
    },
    controlBindings: { ...GBA_CONTROL_BINDINGS, ...manifest.controlBindings },
  };
}

/** The game's keyboard input. With no OGM menu to open, Esc is the game's START. */
export function gbaKeyboardInput(
  bindings: GameManifest['controlBindings'],
  hostMenu: boolean,
): Pick<RuntimeInputOptions, 'escapeAsAction' | 'mapping'> {
  const keyboard = { ...(hostMenu ? {} : { Escape: 'start' }), ...bindings };
  return { escapeAsAction: !hostMenu, mapping: { keyboard, touch: 'tap', gamepad: {}, pointerLock: false } };
}

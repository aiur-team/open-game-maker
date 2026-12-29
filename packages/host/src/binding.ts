import type { GameManifest } from '@ogm/contracts/game';
import type { HostBinding, HostButton, HostControlSet } from '@ogm/contracts/input';
import type { InputProfile } from '@ogm/contracts/input-profile';

import { DEFAULT_GAMEPAD_BUTTONS, defaultGamepadMapping, type ActionKinds, type GamepadMapping } from './gamepad.js';
import { profileFor, resolveConfirm } from './input-profile.js';

const SHOULDERS: readonly HostButton[] = ['l1', 'r1', 'l2', 'r2'];
const FACE: readonly HostButton[] = ['south', 'west', 'east', 'north'];
const SLOTS = { top: 'north', left: 'west', right: 'east', bottom: 'south' } as const;
export type PortablePad = Extract<NonNullable<GameManifest['portable']>, { pad?: unknown }>['pad'];

function explicitBindings(
  actions: ActionKinds,
  explicit: Partial<Record<string, HostBinding>> | undefined,
  portablePad: PortablePad,
) {
  const portable = Object.entries(portablePad ?? {}).filter(
    ([action]) => actions[action] === 'button' || actions[action] === 'axis',
  );
  const reserved = new Set<HostBinding>(portable.map(([, binding]) => binding));
  const reservesFace = FACE.some((position) => reserved.has(position));
  const mapping: GamepadMapping = Object.create(null) as GamepadMapping;
  for (const [action, binding] of Object.entries(explicit ?? {})) {
    if (!binding || reserved.has(binding) || (binding === 'faceDiamond' && reservesFace)) continue;
    mapping[action] = binding;
  }
  for (const [action, binding] of portable) mapping[action] = binding;
  return mapping;
}

/** A button's place in the diamond on the screen is also its place on the controller. */
function slotButton(set: HostControlSet, slot: keyof typeof SLOTS | undefined): HostButton | undefined {
  return set.buttonLayout === 'diamond' && slot ? SLOTS[slot] : undefined;
}

export interface BoundControls {
  actions: ActionKinds;
  mapping: GamepadMapping;
  confirm?: string;
  back?: string;
  degraded: string[];
}

/** Give declared controls physical positions without depending on the frame or a live pad. */
export function bindControlSet({
  set,
  actions: declared,
  profile = profileFor(''),
  confirmSetting,
  explicit,
  portablePad,
}: {
  set: HostControlSet | undefined;
  actions: ActionKinds;
  profile?: InputProfile;
  confirmSetting?: 'auto' | 'south' | 'east';
  explicit?: Partial<Record<string, HostBinding>>;
  portablePad?: PortablePad;
}): BoundControls {
  if (!set) {
    const mapping = defaultGamepadMapping(declared, explicitBindings(declared, explicit, portablePad));
    return { actions: declared, mapping, degraded: [] };
  }

  const actions: ActionKinds = Object.create(null) as ActionKinds;
  const mapping: GamepadMapping = Object.create(null) as GamepadMapping;
  const degraded: string[] = [];
  const first = set.layout !== 'tap' && set.stick && declared[set.stick] === 'stick' ? set.stick : undefined;
  const second =
    set.layout === 'two-stick' && set.secondStick && declared[set.secondStick] === 'stick'
      ? set.secondStick
      : undefined;
  const tap =
    set.layout === 'two-stick' && set.secondStickTap && declared[set.secondStickTap] === 'button'
      ? set.secondStickTap
      : undefined;
  const buttons: { action: string; icon?: string; slot?: keyof typeof SLOTS }[] = set.buttons.filter(
    ({ action }) => declared[action] === 'button',
  );
  if (tap && !buttons.some(({ action }) => action === tap)) buttons.push({ action: tap });
  /* Actions without an on-screen button take what is left, so they never cost the player the second stick. */
  const shown = [...buttons];
  for (const action of set.padButtons ?? [])
    if (declared[action] === 'button' && !buttons.some((button) => button.action === action)) buttons.push({ action });
  for (const action of [first, second]) if (action) actions[action] = 'stick';
  for (const { action } of buttons) actions[action] = 'button';
  const overrides = explicitBindings(actions, explicit, portablePad);
  for (const [action, binding] of Object.entries(overrides)) {
    if (Object.hasOwn(actions, action)) mapping[action] = binding;
  }

  const physical = new Set(profile.controls.buttons);
  const explicitButtons = new Set(buttons.flatMap(({ action }) => (mapping[action] ? [mapping[action]!] : [])));
  const freeShoulders = SHOULDERS.filter((button) => physical.has(button) && !explicitButtons.has(button));
  const stickless = profile.controls.sticks === 0;
  const explicitDiamond = Object.entries(mapping).some(
    ([action, binding]) => actions[action] === 'stick' && binding === 'faceDiamond',
  );
  const assignDiamond =
    stickless &&
    second &&
    !mapping[second] &&
    !explicitDiamond &&
    !tap &&
    shown.length <= 4 &&
    shown.filter(({ action }) => !mapping[action]).length <= freeShoulders.length &&
    FACE.every((button) => physical.has(button) && !explicitButtons.has(button));
  if (first) mapping[first] ??= 'leftStick';
  if (second) {
    mapping[second] ??= assignDiamond ? 'faceDiamond' : 'rightStick';
    if (stickless && mapping[second] === 'rightStick') degraded.push(second);
  }

  const diamond = explicitDiamond || assignDiamond;
  const pool = DEFAULT_GAMEPAD_BUTTONS.filter((button) => physical.has(button) && !(diamond && FACE.includes(button)));
  const preferredConfirm = resolveConfirm(profile, confirmSetting);
  const preferredBack = preferredConfirm === 'south' ? 'east' : 'south';
  for (const { action, icon, slot } of buttons) {
    const preferred = icon === 'confirm' ? preferredConfirm : icon === 'back' ? preferredBack : slotButton(set, slot);
    if (preferred && !mapping[action] && pool.includes(preferred) && !explicitButtons.has(preferred)) {
      mapping[action] = preferred;
      explicitButtons.add(preferred);
    }
  }

  // Leave a face position for the quick tap when the second stick cannot physically move.
  const reservedTap =
    stickless && tap && !mapping[tap]
      ? FACE.filter((position) => physical.has(position) && !explicitButtons.has(position)).at(-1)
      : undefined;
  for (const { action } of buttons) {
    if (mapping[action]) continue;
    const available = pool.find(
      (position) => !explicitButtons.has(position) && (action === tap || position !== reservedTap),
    );
    if (available) {
      mapping[action] = available;
      explicitButtons.add(available);
    }
  }
  const confirm = buttons.find(({ action, icon }) => icon === 'confirm' && mapping[action])?.action;
  const back = buttons.find(({ action, icon }) => icon === 'back' && mapping[action])?.action;
  return { actions, mapping, confirm, back, degraded };
}

import type { ControllerLayout, TouchIcon } from '@ogm/contracts/browser';

import type { ControlId } from './layout';
import type { ControlSet } from './presets';

export type ControlKind = 'stick' | 'dpad' | 'aim' | 'button';
export type ControlEntry = { id: ControlId; kind: ControlKind; action: string; name: string };

/** Every control the set draws, in the order a player reads them: sticks first, then buttons. */
export function setControls(set: ControlSet | undefined): ControlEntry[] {
  if (!set) return [];
  const entries: ControlEntry[] = [];
  if (set.stick && set.layout !== 'tap') {
    const kind = set.layout === 'dpad' ? 'dpad' : 'stick';
    entries.push({ id: `stick:${set.stick}`, kind, action: set.stick, name: kind === 'dpad' ? 'D-pad' : 'Stick' });
  }
  if (set.secondStick && set.layout === 'two-stick')
    entries.push({ id: `stick:${set.secondStick}`, kind: 'aim', action: set.secondStick, name: 'Aim stick' });
  for (const button of set.buttons)
    entries.push({ id: `button:${button.action}`, kind: 'button', action: button.action, name: button.label });
  return entries;
}

/** Map a control to another action of the same kind; the button keeps its icon and words until changed. */
export function remap(set: ControlSet, entry: ControlEntry, action: string): ControlSet {
  if (entry.kind === 'button')
    return {
      ...set,
      buttons: set.buttons.map((button) => (button.action === entry.action ? { ...button, action } : button)),
    };
  return entry.kind === 'aim' ? { ...set, secondStick: action } : { ...set, stick: action };
}

export function setIcon(set: ControlSet, action: string, icon: TouchIcon): ControlSet {
  return { ...set, buttons: set.buttons.map((button) => (button.action === action ? { ...button, icon } : button)) };
}

/** Floating sticks re-centre under the thumb; the first stick floats unless fixed, the second only when asked. */
export function isFloating(set: ControlSet, kind: ControlKind): boolean {
  if (kind === 'stick') return set.stickMode !== 'fixed';
  if (kind === 'aim') return set.secondStickMode === 'floating';
  return false;
}

export function setFloating(set: ControlSet, kind: ControlKind, floating: boolean): ControlSet {
  const mode = floating ? 'floating' : 'fixed';
  if (kind === 'stick') return { ...set, stickMode: mode };
  if (kind === 'aim') return { ...set, secondStickMode: mode };
  return set;
}

/** The button a quick tap on the aim stick fires (Goblin Cellar's sword), or none. */
export function setTap(set: ControlSet, action: string | undefined): ControlSet {
  const next = { ...set, secondStickTap: action };
  if (!action) delete next.secondStickTap;
  return next;
}

/** Carry a control's places over when it is remapped, since its id follows its action. */
export function rekey(layout: ControllerLayout, from: ControlId, to: ControlId): ControllerLayout {
  const next = { ...layout };
  for (const shape of ['portrait', 'landscape'] as const) {
    const places = layout[shape];
    const moved = places?.[from];
    if (!places || !moved) continue;
    next[shape] = { ...Object.fromEntries(Object.entries(places).filter(([key]) => key !== from)), [to]: moved };
  }
  return next;
}

import { bindControlSet, profileFor } from '@gm/host';
import type { GameManifest } from '@ogm/contracts/browser';
import type { InputProfile } from '@ogm/contracts/input-profile';
import { actionIcon, actionLabel, TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';

import { keyName } from './control-keys';

export type ControlGlyph = { label: string; svg?: string; key?: string };
export type ControlRow = { action: string; label: string; glyphs: ControlGlyph[] };
type Inputs = GameManifest['inputs'];
type PortablePad = Parameters<typeof bindControlSet>[0]['portablePad'];

const svg = (body: string) =>
  `<svg viewBox="0 0 256 256" width="100%" height="100%" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="16">${body}</g></svg>`;
const STICK = svg('<circle cx="128" cy="128" r="100"/><circle cx="128" cy="128" r="48" fill="currentColor"/>');
const FACE = ['north', 'east', 'south', 'west'] as const;
const FACE_POINTS = [
  [128, 52],
  [204, 128],
  [128, 204],
  [52, 128],
];
const faceGlyph = (lit: readonly string[]) =>
  svg(
    FACE.map((position, index) => {
      const [x, y] = FACE_POINTS[index]!;
      return `<circle cx="${x}" cy="${y}" r="34"${lit.includes(position) ? ' fill="currentColor"' : ''}/>`;
    }).join(''),
  );
const PAD_NAMES: Record<string, string> = {
  north: 'Top button',
  east: 'Right button',
  south: 'Bottom button',
  west: 'Left button',
  faceDiamond: 'Face buttons',
  leftStick: 'Left stick',
  rightStick: 'Right stick',
};
const PAD_KEYS: Record<string, string> = {
  l1: 'L1',
  r1: 'R1',
  l2: 'L2',
  r2: 'R2',
  l3: 'L3',
  r3: 'R3',
  select: 'Select',
  start: 'Start',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  shoulders: 'L1 R1',
};

function padGlyph(binding: string): ControlGlyph {
  if (binding === 'leftStick' || binding === 'rightStick') return { label: PAD_NAMES[binding]!, svg: STICK };
  if (binding === 'faceDiamond') return { label: PAD_NAMES[binding]!, svg: faceGlyph(FACE) };
  if (PAD_NAMES[binding]) return { label: PAD_NAMES[binding], svg: faceGlyph([binding]) };
  return { label: binding, key: PAD_KEYS[binding] ?? binding };
}

/** Every control the game declares, once, in the order its control sets list them. */
function declaredControls(inputs: Inputs): Map<string, string> {
  const rows = new Map<string, string>();
  const add = (action: string | undefined, label?: string) => {
    if (action && Object.hasOwn(inputs.actions, action) && !rows.has(action))
      rows.set(action, label ?? actionLabel(action));
  };
  const sets = Object.values(inputs.controls ?? {});
  for (const set of sets) {
    if (set.layout !== 'tap') add(set.stick);
    if (set.layout === 'two-stick') add(set.secondStick);
    for (const button of set.buttons) add(button.action, button.label);
  }
  if (!sets.length) for (const action of Object.keys(inputs.actions)) add(action);
  return rows;
}

function touchGlyph(inputs: Inputs, action: string, label: string): ControlGlyph {
  if (inputs.actions[action] === 'stick') return { label: `${label} stick`, svg: STICK };
  const declared = Object.values(inputs.controls ?? {})
    .flatMap((set) => set.buttons)
    .find((button) => button.action === action);
  return { label, svg: TOUCH_ICON_SVG[declared?.icon ?? actionIcon(action, inputs.icons)] };
}

function padBindings(inputs: Inputs, profile: InputProfile, portablePad: PortablePad): Map<string, Set<string>> {
  const sets = Object.values(inputs.controls ?? {});
  const result = new Map<string, Set<string>>();
  for (const set of sets.length ? sets : [undefined]) {
    const { mapping } = bindControlSet({ set, actions: inputs.actions, profile, portablePad });
    for (const [action, binding] of Object.entries(mapping))
      result.set(action, (result.get(action) ?? new Set()).add(binding));
  }
  return result;
}

function keyGlyphs(bindings: Record<string, string> | undefined, action: string): ControlGlyph[] {
  return Object.entries(bindings ?? {})
    .filter(([, bound]) => bound === action || bound.startsWith(`${action}.`))
    .map(([code]) => ({ label: code, key: keyName(code) }));
}

export function gameControlRows({
  inputs,
  modality,
  profile = profileFor(''),
  keyboardBindings,
  portablePad,
}: {
  inputs: Inputs;
  modality: 'touch' | 'gamepad' | 'keyboard';
  profile?: InputProfile;
  keyboardBindings?: Record<string, string>;
  portablePad?: PortablePad;
}): ControlRow[] {
  const pad = modality === 'gamepad' ? padBindings(inputs, profile, portablePad) : undefined;
  return [...declaredControls(inputs)].map(([action, label]) => ({
    action,
    label,
    glyphs:
      modality === 'touch'
        ? [touchGlyph(inputs, action, label)]
        : pad
          ? [...(pad.get(action) ?? [])].map(padGlyph)
          : keyGlyphs(keyboardBindings, action),
  }));
}

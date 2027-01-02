import { bindControlSet, externalPadBinding, profileFor } from '@gm/host';
import { askedControls, type GameManifest } from '@ogm/contracts/browser';
import type { InputProfile } from '@ogm/contracts/input-profile';
import { actionIcon, actionLabel, TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';

import { keyName } from './control-keys';

export type ControlGlyph = { label: string; svg?: string; key?: string };
export type ControlRow = { action: string; label: string; glyphs: ControlGlyph[] };
type Inputs = GameManifest['inputs'];
type PortablePad = Parameters<typeof bindControlSet>[0]['portablePad'];

/* Pad glyphs copy the GameControls board (GameControls.dc.html:41-43): a 24 grid, 1.6 strokes, round joins. */
const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">${body}</g></svg>`;
const STICK = svg('<circle cx="12" cy="12" r="9.4"/><circle cx="12" cy="12" r="4.2" fill="currentColor"/>');
/* The host reads the D-pad with the left-stick action, so that row shows the D-pad (GameControls artboard). */
const DPAD = svg('<path d="M9 2.5h6v6.5h6.5v6H15v6.5H9V15H2.5V9H9z"/>');
const FACE = ['north', 'east', 'south', 'west'] as const;
const FACE_POINTS = [
  [12, 4.6],
  [19.4, 12],
  [12, 19.4],
  [4.6, 12],
];
const faceGlyph = (lit: readonly string[]) =>
  svg(
    FACE.map((position, index) => {
      const [x, y] = FACE_POINTS[index]!;
      return `<circle cx="${x}" cy="${y}" r="3.4"${lit.includes(position) ? ' fill="currentColor"' : ''}/>`;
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
  dpad: 'D-pad',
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

/* The host's pointer overlay names and binds these itself (frame-pointer.ts, pointer-overlay-view.ts). */
const POINTER_LABELS: Record<string, string> = {
  position: 'Move',
  primary: 'Click',
  secondary: 'Right-click',
  drag: 'Drag',
  zoom: 'Zoom',
  walk: 'Walk',
  look: 'Look',
};
const POINTER_PAD: Record<string, string> = {
  position: 'leftStick',
  primary: 'south',
  secondary: 'west',
  drag: 'north',
  zoom: 'shoulders',
};
const POINTER_KEYS: Record<string, string[]> = {
  position: ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'],
  primary: ['Enter', 'Space'],
  secondary: ['KeyQ'],
  drag: ['KeyF'],
  walk: ['KeyW', 'KeyA', 'KeyS', 'KeyD'],
};

function padGlyph(binding: string): ControlGlyph {
  const stick = /^(left|right)Stick[XY]?$/u.exec(binding);
  if (binding === 'leftStick') return { label: 'Left stick or D-pad', svg: DPAD };
  if (binding === STICK_ONLY) return { label: PAD_NAMES.leftStick!, svg: STICK };
  if (stick) return { label: PAD_NAMES[`${stick[1]}Stick`]!, svg: STICK };
  if (binding === 'dpad') return { label: PAD_NAMES.dpad!, svg: DPAD };
  if (binding === 'faceDiamond') return { label: PAD_NAMES[binding]!, svg: faceGlyph(FACE) };
  if (PAD_NAMES[binding]) return { label: PAD_NAMES[binding], svg: faceGlyph([binding]) };
  return { label: PAD_KEYS[binding] ?? binding, key: PAD_KEYS[binding] ?? binding };
}

/** Every control the game declares, once, in the order its control sets list them. */
function declaredControls(inputs: Inputs, touch: boolean): Map<string, string> {
  const rows = new Map<string, string>();
  const add = (action: string | undefined, label?: string) => {
    if (action && Object.hasOwn(inputs.actions, action) && !rows.has(action))
      rows.set(action, label ?? actionLabel(action));
  };
  const sets = Object.values(inputs.controls ?? {});
  for (const set of sets) {
    for (const [field, action] of Object.entries(set.pointer ?? {})) add(action, POINTER_LABELS[field]);
    for (const [field, action] of Object.entries(set.pc ?? {})) add(action, POINTER_LABELS[field]);
    if (set.layout !== 'tap') add(set.stick);
    if (set.layout === 'two-stick') add(set.secondStick);
    for (const button of set.buttons) add(button.action, button.label);
  }
  /* Last, so an action that another set shows on screen keeps the label it has there. */
  if (!touch) for (const action of sets.flatMap((set) => set.padButtons ?? [])) add(action);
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

/* The host merges the D-pad into the left stick only for its own maps that leave the D-pad unmapped (gamepad-read.ts). */
const STICK_ONLY = 'leftStick:alone';
const withoutDpad = (mapping: Record<string, string>) =>
  Object.fromEntries(Object.entries(mapping).map(([action, b]) => [action, b === 'leftStick' ? STICK_ONLY : b]));

/* Mirrors the host's choice per layout: a pointer set's fixed map, an external game's own map, else bindControlSet. */
function layoutPadMapping(
  inputs: Inputs,
  layout: string | undefined,
  profile: InputProfile,
  portablePad: PortablePad,
): Record<string, string> {
  const set = layout === undefined ? undefined : inputs.controls?.[layout];
  if (set?.pointer)
    return Object.fromEntries(Object.entries(set.pointer).map(([field, action]) => [action, POINTER_PAD[field]!]));
  const external = inputs.externalGamepadMappings;
  if (external && typeof external === 'object' && !Array.isArray(external)) {
    const bindings: unknown = layout === undefined ? undefined : (external as Record<string, unknown>)[layout];
    const mapping: Record<string, string> = {};
    if (bindings && typeof bindings === 'object')
      for (const [action, alias] of Object.entries(bindings)) {
        const kind = Object.hasOwn(inputs.actions, action) ? inputs.actions[action] : undefined;
        const binding = kind && externalPadBinding(kind, alias);
        if (binding) mapping[action] = binding;
      }
    const pause = inputs.externalPauseAction;
    if (typeof pause === 'string' && inputs.actions[pause] === 'button') mapping[pause] = 'start';
    return withoutDpad(mapping);
  }
  const { mapping } = bindControlSet({ set, actions: inputs.actions, profile, portablePad });
  return Object.values(mapping).includes('dpad') ? withoutDpad(mapping) : mapping;
}

function padBindings(inputs: Inputs, profile: InputProfile, portablePad: PortablePad): Map<string, Set<string>> {
  const layouts = Object.keys(askedControls(inputs.controls ?? {}));
  const result = new Map<string, Set<string>>();
  for (const layout of layouts.length ? layouts : [undefined])
    for (const [action, binding] of Object.entries(layoutPadMapping(inputs, layout, profile, portablePad)))
      result.set(action, (result.get(action) ?? new Set()).add(binding));
  return result;
}

function pointerField(inputs: Inputs, action: string): string | undefined {
  for (const set of Object.values(inputs.controls ?? {}))
    for (const [field, bound] of Object.entries({ ...set.pointer, ...set.pc })) if (bound === action) return field;
  return undefined;
}

function keyGlyphs(inputs: Inputs, bindings: Record<string, string> | undefined, action: string): ControlGlyph[] {
  const field = pointerField(inputs, action);
  if (field === 'zoom')
    return [
      { label: 'Plus', key: '+' },
      { label: 'Minus', key: '−' },
    ];
  if (field) return (POINTER_KEYS[field] ?? []).map((code) => ({ label: code, key: keyName(code) }));
  return Object.entries(bindings ?? {})
    .filter(([, bound]) => bound === action || bound.startsWith(`${action}.`))
    .map(([code]) => ({ label: code, key: keyName(code) }));
}

/** The app's own controller buttons (#5005): the shoulders jump between areas (`cycleZone` in lib/input/focus.tsx). */
export function appControlRows(): ControlRow[] {
  return [
    { action: 'app.zone', label: 'Next area / previous area', glyphs: [padGlyph('shoulders')] },
    { action: 'app.move', label: 'Move', glyphs: [padGlyph('leftStick')] },
    { action: 'app.choose', label: 'Choose', glyphs: [padGlyph('south')] },
    { action: 'app.back', label: 'Back', glyphs: [padGlyph('east')] },
  ];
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
  return [...declaredControls(inputs, modality === 'touch')].map(([action, label]) => ({
    action,
    label,
    glyphs:
      modality === 'touch'
        ? [touchGlyph(inputs, action, label)]
        : pad
          ? [...(pad.get(action) ?? [])].map(padGlyph)
          : keyGlyphs(inputs, keyboardBindings, action),
  }));
}

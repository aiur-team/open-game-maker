import { HOST_BUTTONS, type HostButton } from '@ogm/contracts/host-buttons';
import type { InputProfile, InputSource } from '@ogm/contracts/input-profile';

import generic from './profiles/generic-standard.json' with { type: 'json' };
import miyoo from './profiles/miyoo-mini-flip.json' with { type: 'json' };
import rg35xx from './profiles/rg35xx-plus.json' with { type: 'json' };
import deck from './profiles/steam-deck.json' with { type: 'json' };
import trimui from './profiles/trimui-smart-pro.json' with { type: 'json' };

/** Each shipped JSON file is validated against the export contract in the package tests. */
const genericStandard = generic as InputProfile;
export const INPUT_PROFILES: readonly InputProfile[] = [miyoo, deck, rg35xx, trimui, genericStandard] as InputProfile[];

export interface StandardPad {
  readonly id: string;
  readonly index: number;
  readonly connected: boolean;
  readonly mapping: string;
  readonly timestamp: number;
  readonly buttons: readonly { readonly pressed: boolean; readonly touched: boolean; readonly value: number }[];
  readonly axes: readonly number[];
}

export interface EvdevState {
  held: Set<number>;
  timestamp?: number;
}

export interface SdlJoystickState {
  readonly buttons: readonly boolean[];
  readonly axes?: readonly number[];
  readonly hat?: number;
  readonly timestamp?: number;
}

const testId = 'OGM profile ';
const stickAxes = { leftX: 0, leftY: 1, rightX: 2, rightY: 3 } as const;
const hatButtons = { up: 1, right: 2, down: 4, left: 8 } as const;
const sdlNames: Record<HostButton, string> = {
  south: 'a',
  east: 'b',
  west: 'x',
  north: 'y',
  l1: 'leftshoulder',
  r1: 'rightshoulder',
  l2: 'lefttrigger',
  r2: 'righttrigger',
  select: 'back',
  start: 'start',
  l3: 'leftstick',
  r3: 'rightstick',
  up: 'dpup',
  down: 'dpdown',
  left: 'dpleft',
  right: 'dpright',
  menu: 'guide',
};
const sdlAxes = { leftX: 'leftx', leftY: 'lefty', rightX: 'rightx', rightY: 'righty' } as const;

type SdlSource = Extract<InputSource, { kind: 'sdl-joystick' }>;
type AxisMapping = SdlSource['axes'];

export function profileById(id: string): InputProfile | undefined {
  return INPUT_PROFILES.find((profile) => profile.id === id);
}

/** Select profiles from the browser ID or the explicit QA pad ID. */
export function matchProfile(gamepadId: string): InputProfile | undefined {
  if (gamepadId.startsWith(testId)) return profileById(gamepadId.slice(testId.length));
  const id = gamepadId.toLowerCase();
  return INPUT_PROFILES.find((profile) =>
    profile.match.gamepadId?.some((match) => !match.startsWith(testId) && id.includes(match.toLowerCase())),
  );
}

/** Resolve a physical pad to a profile, using the standard layout for unknown devices. */
export function profileFor(gamepadId: string): InputProfile {
  return matchProfile(gamepadId) ?? genericStandard;
}

/** EV_KEY changes held state. Repeat preserves a held key's timestamp. */
export function applyEvdevEvent(state: EvdevState, event: { type: number; code: number; value: number }): void {
  if (event.type !== 1 || (event.value !== 0 && event.value !== 1 && event.value !== 2)) return;
  const pressed = event.value !== 0;
  if (state.held.has(event.code) === pressed) return;
  if (pressed) state.held.add(event.code);
  else state.held.delete(event.code);
  state.timestamp = (state.timestamp ?? 0) + 1;
}

function buttonState(value: number) {
  return { value, pressed: value > 0.5, touched: value > 0 };
}

function virtualPad(profile: InputProfile, index: number, timestamp: number) {
  return {
    id: testId + profile.id,
    index,
    connected: true,
    mapping: 'standard',
    timestamp,
    buttons: HOST_BUTTONS.map(() => buttonState(0)),
    axes: [0, 0, 0, 0],
  };
}

export function standardPadFromEvdev(profile: InputProfile, state: EvdevState, index = 0): StandardPad {
  const pad = virtualPad(profile, index, state.timestamp ?? 0);
  if (profile.source.kind !== 'evdev') return pad;
  for (const [code, button] of Object.entries(profile.source.keys)) {
    if (state.held.has(Number(code))) pad.buttons[HOST_BUTTONS.indexOf(button)] = buttonState(1);
  }
  return pad;
}

function clampStick(value: number): number {
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
}

function applyAxes(
  pad: ReturnType<typeof virtualPad>,
  mapping: AxisMapping,
  axes: readonly number[] | undefined,
  normalize: (value: number) => number,
): void {
  for (const [nativeIndex, axis] of Object.entries(mapping ?? {})) {
    const raw = axes?.[Number(nativeIndex)];
    if (raw === undefined || !Number.isFinite(raw)) continue;
    const value = normalize(raw);
    if (axis === 'l2' || axis === 'r2') pad.buttons[HOST_BUTTONS.indexOf(axis)] = buttonState((value + 1) / 2);
    else pad.axes[stickAxes[axis]] = value;
  }
}

export function standardPadFromSdl(profile: InputProfile, state: SdlJoystickState, index = 0): StandardPad {
  const pad = virtualPad(profile, index, state.timestamp ?? 0);
  const { source } = profile;
  if (source.kind !== 'sdl-joystick') return pad;
  for (const [nativeIndex, button] of Object.entries(source.buttons)) {
    if (state.buttons[Number(nativeIndex)]) pad.buttons[HOST_BUTTONS.indexOf(button)] = buttonState(1);
  }
  if (source.hat) {
    for (const [direction, mask] of Object.entries(hatButtons)) {
      if ((state.hat ?? 0) & mask)
        pad.buttons[HOST_BUTTONS.indexOf(direction as keyof typeof hatButtons)] = buttonState(1);
    }
  }
  applyAxes(pad, source.axes, state.axes, (value) => clampStick(value / (value < 0 ? 32768 : 32767)));
  return pad;
}

export function standardPadFromW3c(profile: InputProfile, original: StandardPad): StandardPad {
  const { source } = profile;
  if (original.mapping !== '' || source.kind !== 'w3c' || !source.buttons) return original;
  const pad = virtualPad(profile, original.index, original.timestamp);
  for (const [nativeIndex, button] of Object.entries(source.buttons)) {
    const state = original.buttons[Number(nativeIndex)];
    if (state) {
      pad.buttons[HOST_BUTTONS.indexOf(button)] = {
        pressed: state.pressed,
        touched: state.touched,
        value: state.value,
      };
    }
  }
  if (source.axes) applyAxes(pad, source.axes, original.axes, clampStick);
  else pad.axes = [0, 1, 2, 3].map((axis) => clampStick(original.axes[axis] ?? 0));
  return { ...pad, id: original.id, connected: original.connected };
}

function isStandardPad(native: object): native is StandardPad {
  const pad = native as Partial<StandardPad>;
  return (
    typeof pad.id === 'string' &&
    typeof pad.index === 'number' &&
    typeof pad.connected === 'boolean' &&
    typeof pad.mapping === 'string' &&
    typeof pad.timestamp === 'number' &&
    Array.isArray(pad.buttons) &&
    Array.isArray(pad.axes)
  );
}

/** Supply one profile's native state to the existing GamepadPoller. */
export function profileGetGamepads(profile: InputProfile, read: () => unknown): () => (StandardPad | null)[] {
  return () => {
    const native = read();
    if (!native || typeof native !== 'object') return [null];
    switch (profile.source.kind) {
      case 'evdev':
        return [
          'held' in native && native.held instanceof Set ? standardPadFromEvdev(profile, native as EvdevState) : null,
        ];
      case 'sdl-joystick':
        return [
          'buttons' in native && Array.isArray(native.buttons) && !('mapping' in native)
            ? standardPadFromSdl(profile, native as SdlJoystickState)
            : null,
        ];
      case 'w3c':
        return [isStandardPad(native) ? standardPadFromW3c(profile, native) : null];
    }
  };
}

export function resolveConfirm(profile?: InputProfile, setting?: 'auto' | 'south' | 'east'): 'south' | 'east' {
  return setting === 'south' || setting === 'east' ? setting : (profile?.confirm ?? 'south');
}

/** Build an SDL GameController mapping line for a native joystick profile. */
export function emitSdlMapping(profile: InputProfile, guid = '00000000000000000000000000000000'): string | undefined {
  const { source } = profile;
  if (source.kind !== 'sdl-joystick') return undefined;
  if (!/^[0-9a-f]{32}$/iu.test(guid)) throw new TypeError('SDL gamepad GUID must have 32 hexadecimal digits');
  const bindings = new Map<string, string>();
  for (const [index, button] of Object.entries(source.buttons)) bindings.set(sdlNames[button], `b${index}`);
  if (source.hat) {
    for (const [direction, mask] of Object.entries(hatButtons)) {
      const name = sdlNames[direction as keyof typeof hatButtons];
      if (!bindings.has(name)) bindings.set(name, `h0.${mask}`);
    }
  }
  for (const [index, axis] of Object.entries(source.axes ?? {})) {
    bindings.set(axis === 'l2' || axis === 'r2' ? sdlNames[axis] : sdlAxes[axis], `a${index}`);
  }
  const orderedNames = [...HOST_BUTTONS.map((button) => sdlNames[button]), ...Object.values(sdlAxes)];
  const mappings = orderedNames.flatMap((name) => {
    const binding = bindings.get(name);
    return binding ? [`${name}:${binding}`] : [];
  });
  return [guid.toLowerCase(), profile.name.replace(/[,\r\n]/gu, ' '), 'platform:Linux', ...mappings].join(',');
}

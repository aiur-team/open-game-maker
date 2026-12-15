import type { GameManifest } from '@ogm/contracts/game';
import type { RigInputMapping } from '@ogm/contracts/input';
import type { InputProfile } from '@ogm/contracts/input-profile';

import { bindControlSet, type PortablePad } from './binding.js';
import type { GameFrameOptions } from './frame.js';
import type { GamepadPoller, GamepadPollerOptions } from './gamepad.js';
import type { TouchOverlay } from './overlay.js';
import { fitPointerRect } from './pointer-cursor.js';

export function pointerFrameRect(iframe: HTMLIFrameElement, presentation: GameManifest['presentation'] | undefined) {
  const rect = iframe.getBoundingClientRect();
  return presentation?.fit === 'fixed' ? fitPointerRect(rect, presentation.minLogical) : rect;
}

export function frameSystemButton(
  options: GameFrameOptions,
  overlay: TouchOverlay,
  pointerPad: () => number,
): GamepadPollerOptions['onSystemButton'] {
  const onSystemButton = options.onSystemButton;
  if (!onSystemButton && !options.onPointerPauseRequest) return;
  return (button, playerIndex, input) => {
    if (onSystemButton) onSystemButton(button, input);
    else if (button === 'pause' && playerIndex === pointerPad()) overlay.requestPointerPause();
  };
}

export function createFrameGamepadUpdater(
  gamepads: GamepadPoller,
  state: () => [
    GameManifest['inputs'] | undefined,
    string,
    Partial<RigInputMapping>['gamepad'],
    PortablePad,
    InputProfile,
  ],
  pointerPauseOnly: boolean,
): (contextChanged?: boolean) => void {
  return (contextChanged = false) => configureFrameGamepad(gamepads, ...state(), contextChanged, pointerPauseOnly);
}

function configureFrameGamepad(
  gamepads: GamepadPoller,
  inputs: GameManifest['inputs'] | undefined,
  layout: string,
  rig: Partial<RigInputMapping>['gamepad'],
  portablePad: PortablePad,
  profile: InputProfile,
  contextChanged: boolean,
  pointerPauseOnly: boolean,
): void {
  const controls = inputs?.controls;
  const selected = controls && Object.hasOwn(controls, layout) ? controls[layout] : undefined;
  const pointerSet = selected?.kind === 'pointer' && !!selected.pointer;
  gamepads.setSystemButtons({
    // A dedicated Menu is another pause input on the active handheld profile.
    pause:
      pointerPauseOnly && !pointerSet
        ? []
        : profile.system.home === 'menu'
          ? [profile.system.pause, 'menu']
          : [profile.system.pause],
    back: pointerPauseOnly ? undefined : profile.system.back,
  });
  if (!inputs) return;
  if (selected?.kind === 'pointer' && selected.pointer) {
    const { position, primary, secondary, drag, zoom } = selected.pointer;
    gamepads.setMapping(
      { [position]: 'leftStick', [primary]: 'south', [secondary]: 'west', [drag]: 'north', [zoom]: 'shoulders' },
      { [position]: 'stick', [primary]: 'button', [secondary]: 'button', [drag]: 'button', [zoom]: 'axis' },
      contextChanged,
      false,
      true,
    );
    return;
  }
  if (!selected && !portablePad) return gamepads.setMapping(rig, inputs.actions, contextChanged);
  const { actions, mapping } = bindControlSet({
    set: selected,
    actions: inputs.actions,
    profile,
    explicit: rig,
    portablePad,
  });
  gamepads.setMapping(mapping, actions, contextChanged, false);
}

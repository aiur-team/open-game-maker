import type { GameManifest } from '@ogm/contracts/game';
import { POINTER_CONTROLS_CAPABILITY, TOUCH_CONTROLS_CAPABILITY, TOUCH_SURFACE_CAPABILITY } from '@ogm/contracts/input';
import type { InputProfile } from '@ogm/contracts/input-profile';

import type { PortablePad } from './binding.js';
import { configureGamepad } from './frame-gamepad.js';
import type { GameFrameOptions } from './frame.js';
import type { GamepadPoller, GamepadPollerOptions } from './gamepad.js';
import type { TouchOverlay } from './overlay.js';
import { fitPointerRect } from './pointer-cursor.js';

export function frameCapabilities(capabilities: string[]): string[] {
  return [
    ...new Set([
      ...capabilities,
      'haptics',
      'host.textEntry',
      'textEntry.touch',
      'host.inputModality',
      POINTER_CONTROLS_CAPABILITY,
      TOUCH_CONTROLS_CAPABILITY,
      TOUCH_SURFACE_CAPABILITY,
      'host.externalGamepadMappings',
    ]),
  ];
}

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
  options: GameFrameOptions,
  state: () => readonly [GameManifest['inputs'] | undefined, string, PortablePad, InputProfile],
): (contextChanged?: boolean) => void {
  const pointerPauseOnly = !options.onSystemButton && !!options.onPointerPauseRequest;
  const hostPauseMenu = options.capabilities.includes('host.pause') && options.capabilities.includes('host.menuResume');
  return (contextChanged = false) => {
    const [controlInputs, layout, portablePad, profile] = state();
    const controls = controlInputs?.controls;
    const selected = controls && Object.hasOwn(controls, layout) ? controls[layout] : undefined;
    if (selected?.kind === 'pointer' && selected.pointer) {
      gamepads.setSystemButtons({
        pause: profile.system.home === 'menu' ? [profile.system.pause, 'menu'] : [profile.system.pause],
        back: pointerPauseOnly ? undefined : profile.system.back,
      });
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
    configureGamepad({
      gamepads,
      controlInputs,
      profile,
      layout,
      portablePad,
      inputMapping: options.inputMapping,
      onSystemButton: !!options.onSystemButton,
      hostPauseMenu,
      contextChanged,
      pointerPauseOnly,
    });
  };
}

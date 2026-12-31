import type { GameManifest } from '@ogm/contracts/game';
import type { InputProfile } from '@ogm/contracts/input-profile';

import { bindControlSet, type PortablePad } from './binding.js';
import type { GameFrameOptions } from './frame.js';
import type { GamepadPoller, GamepadSystemInput } from './gamepad.js';
import { resolveConfirm } from './input-profile.js';
import { externalPadBinding, externalPadOverride, type ExternalGamepadMapping } from './gamepad-external.js';

type GamepadConfiguration = {
  gamepads: GamepadPoller;
  controlInputs: GameManifest['inputs'] | undefined;
  profile: InputProfile;
  layout: string;
  portablePad: PortablePad;
  inputMapping: GameFrameOptions['inputMapping'];
  onSystemButton: boolean;
  hostPauseMenu: boolean;
  contextChanged: boolean;
  pointerPauseOnly: boolean;
};

export function configureGamepad({
  gamepads,
  controlInputs,
  profile,
  layout,
  portablePad,
  inputMapping,
  onSystemButton,
  hostPauseMenu,
  contextChanged,
  pointerPauseOnly,
}: GamepadConfiguration): void {
  const declaredPause = controlInputs?.externalPauseAction;
  const pauseAction =
    typeof declaredPause === 'string' && controlInputs?.actions[declaredPause] === 'button' ? declaredPause : undefined;
  const externalMappings = controlInputs?.externalGamepadMappings;
  // An external game can use Start directly when its embedding surface lacks pause and resume.
  const pause: GamepadSystemInput['button'][] =
    pointerPauseOnly || (!hostPauseMenu && (pauseAction || externalMappings)) ? [] : [profile.system.pause];
  if (!pointerPauseOnly && profile.system.home === 'menu') pause.push('menu');
  gamepads.setSystemButtons({ pause, back: pointerPauseOnly ? undefined : profile.system.back });
  gamepads.setMenuConfirm(resolveConfirm(profile));
  if (!controlInputs) return;
  if (externalMappings && typeof externalMappings === 'object' && !Array.isArray(externalMappings)) {
    const bindings = (externalMappings as Record<string, unknown>)[layout];
    const actions: GameManifest['inputs']['actions'] = Object.create(null) as GameManifest['inputs']['actions'];
    const mapping = Object.create(null) as ExternalGamepadMapping;
    const overrides = inputMapping?.gamepad;
    if (bindings && typeof bindings === 'object' && !Array.isArray(bindings)) {
      for (const [action, alias] of Object.entries(bindings)) {
        if (!Object.hasOwn(controlInputs.actions, action)) continue;
        const kind = controlInputs.actions[action];
        if (!kind) continue;
        const binding = externalPadBinding(kind, alias);
        if (!binding) continue;
        if (pauseAction && action !== pauseAction && binding === 'start') continue;
        actions[action] = kind;
        const override =
          overrides && Object.hasOwn(overrides, action) ? externalPadOverride(kind, overrides[action]) : undefined;
        const reserved =
          (pauseAction && override === 'start') || (onSystemButton && pause.some((key) => key === override));
        mapping[action] = override && !reserved ? override : binding;
      }
    }
    if (pauseAction) {
      actions[pauseAction] = 'button';
      mapping[pauseAction] = 'start';
    }
    gamepads.setExternalMapping(mapping, actions, contextChanged);
    return;
  }
  const gamepadMapping = pauseAction ? { ...inputMapping?.gamepad } : inputMapping?.gamepad;
  if (pauseAction && gamepadMapping) {
    for (const [action, binding] of Object.entries(gamepadMapping))
      if (action !== pauseAction && binding === 'start') delete gamepadMapping[action];
    gamepadMapping[pauseAction] = 'start';
  }
  const controls = controlInputs.controls;
  const selected = controls && Object.hasOwn(controls, layout) ? controls[layout] : undefined;
  if (!selected && !portablePad) return gamepads.setMapping(gamepadMapping, controlInputs.actions, contextChanged);
  const { actions, mapping } = bindControlSet({
    set: selected,
    actions: controlInputs.actions,
    profile: profile,
    explicit: gamepadMapping,
    portablePad,
  });
  if (pauseAction) {
    actions[pauseAction] = 'button';
    mapping[pauseAction] = 'start';
  }
  gamepads.setMapping(mapping, actions, contextChanged, false);
}

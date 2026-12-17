import { HOST_BUTTONS, type ActionValue } from '@ogm/contracts/input';

import { EXTERNAL_AXES, isExternalAxis, readAxis, type PollBinding } from './gamepad-external.js';
import { directionalVector } from './gamepad-internals.js';
import {
  DPAD_BUTTONS,
  FACE_BUTTONS,
  normalizeDiagonal,
  type ActionKinds,
  type GamepadBinding,
  type PhysicalBinding,
} from './gamepad-mapping.js';
import type { StandardPad } from './input-profile.js';

export function readGamepadBinding(
  pad: StandardPad,
  binding: PollBinding,
  kind: ActionKinds[string],
  blocked: ReadonlySet<PhysicalBinding> | undefined,
  mappedBindings: ReadonlySet<GamepadBinding>,
  externalMapping: boolean,
): ActionValue {
  if (isExternalAxis(binding)) {
    return blocked?.has(binding) || blocked?.has(EXTERNAL_AXES[binding].stick) ? 0 : readAxis(pad, binding);
  }
  if (binding === 'leftStick' || binding === 'rightStick') {
    const analogBlocked =
      blocked?.has(binding) || blocked?.has(`${binding}X`) || (kind !== 'axis' && blocked?.has(`${binding}Y`));
    let vector = analogBlocked ? { x: 0, y: 0 } : { x: readAxis(pad, `${binding}X`), y: readAxis(pad, `${binding}Y`) };
    if (binding === 'leftStick' && !externalMapping && !mappedBindings.has('dpad')) {
      const dpad = normalizeDiagonal(directionalVector(pad, DPAD_BUTTONS, blocked, mappedBindings));
      if (Math.hypot(dpad.x, dpad.y) > Math.hypot(vector.x, vector.y)) vector = dpad;
    }
    return kind === 'axis' ? vector.x : vector;
  }
  if (binding === 'dpad') return directionalVector(pad, DPAD_BUTTONS, blocked, mappedBindings);
  if (binding === 'faceDiamond') return normalizeDiagonal(directionalVector(pad, FACE_BUTTONS, blocked));
  if (binding === 'shoulders') {
    const left = blocked?.has('l1') ? 0 : (pad.buttons[HOST_BUTTONS.indexOf('l1')]?.value ?? 0);
    const right = blocked?.has('r1') ? 0 : (pad.buttons[HOST_BUTTONS.indexOf('r1')]?.value ?? 0);
    return kind === 'axis' ? right - left : false;
  }
  const button = blocked?.has(binding) ? undefined : pad.buttons[HOST_BUTTONS.indexOf(binding)];
  return kind === 'axis' ? (button?.value ?? 0) : (button?.pressed ?? false);
}

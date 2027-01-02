/** The controls a game declares as they lie on a controller: bound as the app binds them. */
import { bindControlSet } from '@gm/host';
import { HOST_BUTTONS, type HostButton } from '@ogm/contracts/input';
import type { InputPlan } from '../src/qa/input-check';

const WAYS = [
  ['right', 1, 0],
  ['down', 0, 1],
  ['left', -1, 0],
  ['up', 0, -1],
] as const;
const FACES: Record<string, HostButton> = { right: 'east', down: 'south', left: 'west', up: 'north' };

export type PadControl = { name: string; buttons: HostButton[]; axes: number[] };

/** Nothing for a pointer set, whose controller moves a pointer over the game's own picture. */
export function padControls(set: InputPlan['sets'][string] | undefined, actions: InputPlan['actions']): PadControl[] {
  if (set?.pointer) return [];
  const bound = bindControlSet({ set, actions });
  return Object.entries(bound.mapping).flatMap(([action, binding]): PadControl[] => {
    if (bound.actions[action] === 'stick')
      return WAYS.map(([way, x, y]) => ({
        name: `${action}.${way} (${binding})`,
        buttons: binding === 'dpad' ? [way] : binding === 'faceDiamond' ? [FACES[way]!] : [],
        axes: binding === 'leftStick' ? [x, y] : binding === 'rightStick' ? [0, 0, x, y] : [],
      }));
    const button = HOST_BUTTONS.find((name) => name === binding);
    return button && bound.actions[action] === 'button'
      ? [{ name: `${action} (${button})`, buttons: [button], axes: [] }]
      : [];
  });
}

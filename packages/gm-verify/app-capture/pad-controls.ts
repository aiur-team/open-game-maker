/** The controls a game declares as they lie on a controller: bound as the app binds them. */
import { bindControlSet, externalPadBinding } from '@gm/host';
import { HOST_BUTTONS, type HostButton } from '@ogm/contracts/input';
import type { InputPlan } from '../src/qa/input-check';

const WAYS = [
  ['right', 1, 0],
  ['down', 0, 1],
  ['left', -1, 0],
  ['up', 0, -1],
] as const;
const FACES: Record<string, HostButton> = { right: 'east', down: 'south', left: 'west', up: 'north' };

type PortablePad = Parameters<typeof bindControlSet>[0]['portablePad'];
type PadPlan = Pick<InputPlan, 'sets' | 'actions' | 'padMaps'>;
export type PadControl = { name: string; buttons: HostButton[]; axes: number[] };

/** Where the app puts each action of a set: an imported game's own map, else the host's. */
function bindings(layout: string, { sets, actions, padMaps }: PadPlan): Record<string, string> {
  const { external, pause, portable } = padMaps;
  const own: Record<string, string> = {};
  const start = pause && actions[pause] === 'button' ? pause : undefined;
  if (external)
    for (const [action, alias] of Object.entries(external[layout] ?? {})) {
      const kind = actions[action];
      const binding = kind && externalPadBinding(kind, alias);
      /* The host keeps Start for the declared pause alone. */
      if (binding && !(start && action !== start && binding === 'start')) own[action] = binding;
    }
  const mapping = external
    ? own
    : bindControlSet({ set: sets[layout], actions, portablePad: portable as PortablePad }).mapping;
  return { ...mapping, ...(start ? { [start]: 'start' } : {}) };
}

/**
 * Nothing for a pointer set, whose controller moves a pointer over the game's own picture. A control of the set without a
 * place on the controller comes without buttons and axes.
 */
export function padControls(layout: string, set: InputPlan['sets'][string], plan: PadPlan): PadControl[] {
  if (set.pointer) return [];
  const mapping = bindings(layout, plan);
  const drawn = [
    set.stick,
    set.secondStick,
    set.secondStickTap,
    ...set.buttons.map(({ action }) => action),
    ...(set.padButtons ?? []),
  ];
  return [...new Set([...Object.keys(mapping), ...drawn.filter((action) => !!action)])].flatMap(
    (action): PadControl[] => {
      const binding = mapping[action!];
      const name = `${action} (${binding})`;
      if (!binding) return [{ name: action!, buttons: [], axes: [] }];
      if (plan.actions[action!] === 'stick')
        return WAYS.map(([way, x, y]) => ({
          name: `${action}.${way} (${binding})`,
          buttons: binding === 'dpad' ? [way] : binding === 'faceDiamond' ? [FACES[way]!] : [],
          axes: binding === 'leftStick' ? [x, y] : binding === 'rightStick' ? [0, 0, x, y] : [],
        }));
      const button = HOST_BUTTONS.find((one) => one === binding);
      return [{ name, buttons: button && plan.actions[action!] === 'button' ? [button] : [], axes: [] }];
    },
  );
}

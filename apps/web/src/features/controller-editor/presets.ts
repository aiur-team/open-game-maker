import { actionIcon, actionLabel } from '@ogm/contracts/touch-icons';
import type { GameManifest } from '@ogm/contracts/browser';

type Inputs = GameManifest['inputs'];
export type ControlSet = NonNullable<Inputs['controls']>[string];
type Button = ControlSet['buttons'][number];

/** `game` is the game's own gameplay set; the rest are the standard layouts a player or creator can start from. */
export const PRESETS = ['game', 'diamond', 'dpad', 'stick', 'aim'] as const;
export type PresetId = (typeof PRESETS)[number];

const sticksOf = (inputs: Inputs) => Object.keys(inputs.actions).filter((action) => inputs.actions[action] === 'stick');

/** The game's buttons in display order: its gameplay set's buttons, else every button action with its icon. */
function buttonsOf(inputs: Inputs): Button[] {
  const declared = inputs.controls?.gameplay?.buttons;
  if (declared?.length) return declared.map(({ action, icon, label, behavior }) => ({ action, icon, label, behavior }));
  return Object.keys(inputs.actions)
    .filter((action) => inputs.actions[action] === 'button')
    .map((action) => ({ action, icon: actionIcon(action, inputs.icons), label: actionLabel(action), behavior: 'tap' }));
}

/**
 * The gameplay set a preset builds from the game's own actions and buttons, or undefined when the game cannot use it:
 * every preset but `game` needs a stick to move, and `aim` needs a second stick and a button for its tap.
 */
export function presetSet(inputs: Inputs, preset: PresetId): ControlSet | undefined {
  if (preset === 'game') return inputs.controls?.gameplay;
  const [move, aim] = sticksOf(inputs);
  const buttons = buttonsOf(inputs);
  if (!move) return undefined;
  if (preset === 'aim') {
    /* Keep the game's own tap (Goblin Cellar swings), else the first button moves onto the aim stick. */
    const declared = inputs.controls?.gameplay?.secondStickTap;
    const tap = declared && inputs.actions[declared] === 'button' ? declared : buttons[0]?.action;
    if (!aim || !tap) return undefined;
    return {
      layout: 'two-stick',
      stick: move,
      secondStick: aim,
      secondStickMode: 'floating',
      secondStickTap: tap,
      buttons: buttons.filter((button) => button.action !== tap).slice(0, 4),
    };
  }
  const four = buttons.slice(0, 4);
  if (preset === 'diamond') return { layout: 'stick', stick: move, buttonLayout: 'diamond', buttons: four };
  return { layout: preset === 'dpad' ? 'dpad' : 'stick', stick: move, buttons: four };
}

/** The game's inputs with its gameplay set replaced, which the host overlay draws as it would in play. */
export function withGameplay(inputs: Inputs, set: ControlSet): Inputs {
  return { ...inputs, controls: { ...inputs.controls, gameplay: set } };
}

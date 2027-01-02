/** What a game declares for its screens of play, as each way of playing offers it (#4896). */
import { isPlay } from '../src/qa/input-check';
import { keyboardInputs, touchInputs, type ReachInput } from '../src/qa/reach';
import { AIMS, type InputHand, type Try } from './input-hands';
import { padControls } from './pad-controls';

/** `sets`: the control sets that have it; without them it is there on every screen, as a key of no set is. */
export type Offered = Try & {
  sets?: string[];
  /** Why the check cannot try it. */
  untried?: string;
};

export const actionOf = (name: string): string => name.split(' (')[0]!;
const untried = (name: string, why: string, sets: string[]): Offered => ({
  ...{ name, sets, untried: why },
  press: async () => false,
});

/** The sets that have each of these inputs, by its name. */
function bySet<Input extends { name: string }>(sets: [string, Input[]][]): [Input, string[]][] {
  const found = new Map<string, [Input, string[]]>();
  for (const [set, inputs] of sets)
    for (const input of inputs) {
      const seen = found.get(input.name);
      if (seen) seen[1].push(set);
      else found.set(input.name, [input, [set]]);
    }
  return [...found.values()];
}

export function offeredControls(hand: InputHand, title: string): Offered[] {
  const { way, plan } = hand;
  const all = Object.entries(plan.sets);
  const play = all.filter(([name]) => isPlay(name, title));
  if (way === 'mouse' && plan.ownMouse) return [];
  /* A second stick aims or turns the camera: where the hero stands says nothing of it. */
  const walks = new Set(play.map(([, { stick }]) => stick));
  const second = new Set(
    play.flatMap(([, { secondStick }]) => (secondStick && !walks.has(secondStick) ? secondStick : [])),
  );
  const aims = (name: string) => AIMS.test(name) || second.has(actionOf(name).split('.')[0]!);
  const held = (input: ReachInput): Offered => ({ ...hand.holds([input])[0]!, aims: aims(input.name) });
  const holds = ([input, sets]: [ReachInput, string[]]): Offered => ({ ...held(input), sets });
  if (way === 'controller')
    return bySet(play.map(([name, set]) => [name, padControls(name, set, plan)])).map(([control, sets]) =>
      control.buttons.length || control.axes.length
        ? {
            ...{ name: control.name, sets, aims: aims(control.name) },
            press: async (atLeast, before) => {
              await before?.();
              await hand.pad(control.buttons, control.axes, Math.max(500, atLeast ?? 0));
              return true;
            },
          }
        : untried(control.name, 'no button or stick of the controller', sets),
    );
  if (way !== 'keyboard') {
    /* A stick that only a drag from a button steers. */
    const drags = play.flatMap(([name, { stick, secondStick, buttons }]) =>
      buttons.flatMap(({ dragStick }) =>
        dragStick && dragStick !== stick && dragStick !== secondStick
          ? [untried(dragStick, 'dragged from a button', [name])]
          : [],
      ),
    );
    const inputs = play.map(([name, set]): [string, ReachInput[]] => [
      name,
      touchInputs([set]).filter(({ move }) => move.kind !== 'tap'),
    ]);
    return [...bySet(inputs).map(holds), ...drags];
  }
  /* A key does what the button or the stick of its action does, where a set has it. One of a menu alone is none of play. */
  const having = (among: typeof all, action: string) =>
    among
      .filter(([, { stick, secondStick, buttons }]) =>
        [stick, secondStick, ...buttons.map((button) => button.action)].some(
          (one) => one && (action === one || action.startsWith(`${one}.`)),
        ),
      )
      .map(([name]) => name);
  return keyboardInputs(plan.bindings).flatMap((input): Offered[] => {
    const sets = having(play, actionOf(input.name));
    if (sets.length) return [holds([input, sets])];
    return having(all, actionOf(input.name)).length ? [] : [held(input)];
  });
}

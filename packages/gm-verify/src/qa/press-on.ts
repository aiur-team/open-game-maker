/** Pressing on in what a button opened, for every check that has to tell a game's own prompt from a menu or a list. */
import { pressCounts } from './input-check.js';
import { promptAnswer, screenBack, secondPress } from './play-state.js';
import { changedCells, type Grid } from './reach.js';

/** A button for help: whatever its screen does with more presses, it is no play. */
export const HELPS = /\b(?:help|controls|how|tutorial|guide|hints?)\b/iu;

/** A button of a running game, and the eyes on it. */
export type PressedButton = {
  name: string;
  /** False when the button was not there to press, or the press left play. */
  press(): Promise<boolean>;
  wait(ms: number): Promise<unknown>;
  /** The game's picture over so many milliseconds, one at least. */
  watch(ms: number): Promise<Grid[]>;
  inPlay(): Promise<boolean>;
  /** How long a press takes, so that a wait to compare with takes as long. */
  pressMs: number;
};

/**
 * Whether the screen a button opened is the game's own prompt for that button, as "A: NEXT": the press it asks for
 * changed more than waiting does, and another press does not just bring the screen back. Undefined when the press did
 * nothing of the kind; `left` when the last press ended play, which leaves it open.
 */
async function prompted(
  button: PressedButton,
  what: ReturnType<typeof secondPress>,
  idle: Grid[],
  first: Grid[],
  second: Grid[],
  stay: number,
): Promise<'play' | 'screen' | 'left' | undefined> {
  const changed = promptAnswer(what, idle, first, second);
  if (HELPS.test(button.name) || !pressCounts(changed, 0)) return undefined;
  await button.wait(button.pressMs);
  const waited = changedCells(second, await button.watch(stay));
  if (!pressCounts(changed, waited)) return undefined;
  /* Play went on with a mark in a still picture: the next press may well bring the next prompt. */
  if (what === 'closed') return 'play';
  if (!(await button.press())) return 'left';
  await button.wait(300);
  const third = await button.watch(stay);
  if (!(await button.inPlay())) return 'left';
  return screenBack(first, second, third) ? 'screen' : 'play';
}

/**
 * Presses a button on that has just changed the picture from `idle` to `first`, and says what more presses do (see
 * `secondPress`): `play` also when they go on in the game's own prompt. Undefined when play ended meanwhile, which
 * leaves it open. `stay` is how long the picture is watched after a press; 0 leaves no time to look for a prompt.
 */
export async function pressOn(
  button: PressedButton,
  idle: Grid[],
  first: Grid[],
  stay: number,
): Promise<ReturnType<typeof secondPress> | undefined> {
  let what: ReturnType<typeof secondPress> = 'same';
  /* A story types its page out: one press completes it, the next turns to another. */
  for (let press = 0, before = first; press < 2 && what === 'same'; press += 1) {
    if (!(await button.press())) return undefined;
    await button.wait(300);
    const after = await button.watch(stay);
    if (!(await button.inPlay())) return undefined;
    what = secondPress(idle, before, after);
    if (what !== 'play' && stay) {
      const says = await prompted(button, what, idle, before, after, stay);
      if (says === 'left') return undefined;
      if (says === 'play') return 'play';
      if (says) break;
    }
    before = after;
  }
  return what;
}

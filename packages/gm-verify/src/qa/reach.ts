/** The pure half of `gm qa reach`: the inputs one way of playing has, and whether a screen answered them. */
import { controlActions, type BotMove } from './playtest.js';

export const REACH_RESULT = 'reach.json';
/** Average brightness, 0 to 255, of every small square of the game's picture. */
export type Grid = readonly number[];
/** In CSS pixels: about one letter. In larger squares one line of dialogue looks like the next. */
export const CELL_PX = 8;

/** A cell answers when it leaves its idle range by more than this, plus half of its idle swing. */
const CELL_MARGIN = 6;
/** So many cells have to answer: a moved focus frame or a new line of text is dozens, a stray spark is a few. */
const CELLS = 8;

/**
 * Did an input change the picture? `idle` is the screen before it, `after` the frames once it was sent. The same cells
 * have to stay outside their idle range in every later frame: a flash the screen makes by itself is gone again in one.
 */
export const answered = (idle: readonly Grid[], after: readonly Grid[]): boolean => changedCells(idle, after) >= CELLS;

/** How many cells `after` changed for good. */
export function changedCells(idle: readonly Grid[], after: readonly Grid[]): number {
  if (!idle.length || !after.length) throw new Error('answered needs pictures from before and after the input');
  let cells = 0;
  for (const cell of idle[0]!.keys()) {
    const before = idle.map((grid) => grid[cell]!);
    const low = Math.min(...before);
    const high = Math.max(...before);
    const margin = CELL_MARGIN + (high - low) * 0.5;
    if (after.every((grid) => grid[cell]! < low - margin || grid[cell]! > high + margin)) cells += 1;
  }
  return cells;
}

export type ReachInput = { name: string; move: BotMove };
export type ReachWay = 'keyboard' | 'touch';

export type ReachControlSet = {
  stick?: string;
  secondStick?: string;
  secondStickMode?: string;
  secondStickTap?: string;
  buttons?: { action: string }[];
};

/** Confirm first (most screens want it), then directions, then the rest; Back last, because it undoes progress. */
function order(action: string): number {
  if (/^(confirm|start)\b/i.test(action)) return 0;
  if (/(^|\.)(left|right|up|down)$/i.test(action)) return 1;
  return /^(back|cancel|menu|pause|quit|exit)\b/i.test(action) ? 3 : 2;
}

const sorted = (inputs: Map<string, ReachInput>): ReachInput[] =>
  [...inputs].sort(([a], [b]) => order(a) - order(b)).map(([, input]) => input);

/** One key per action: the first the manifest binds. */
export function keyboardInputs(bindings: Record<string, string>): ReachInput[] {
  const inputs = new Map<string, ReachInput>();
  for (const [key, action] of Object.entries(bindings))
    if (!inputs.has(action)) inputs.set(action, { name: `${action} (${key})`, move: { kind: 'key', key } });
  return sorted(inputs);
}

const STICK_DIRECTIONS = [
  ['down', 0, 1],
  ['up', 0, -1],
  ['right', 1, 0],
  ['left', -1, 0],
] as const;

/** Rows of taps over the whole picture, closer together than a button is high, from the middle down and around. */
const TAP_ROWS = 16;

/** Every stick direction and button of every control set the host can draw for the game, then taps on the picture. */
export function touchInputs(sets: readonly ReachControlSet[]): ReachInput[] {
  const inputs = new Map<string, ReachInput>();
  for (const { stick, secondStick, secondStickMode, secondStickTap, buttons = [] } of sets) {
    for (const name of [stick, secondStick])
      if (name)
        for (const [direction, dx, dy] of STICK_DIRECTIONS)
          inputs.set(`${name}.${direction}`, {
            name: `${name}.${direction}`,
            move: { kind: 'stick', stick: name, dx, dy },
          });
    for (const move of controlActions({
      ...(secondStick ? { secondStick } : {}),
      ...(secondStickTap && secondStickMode === 'floating' ? { secondStickTap } : {}),
      buttons: buttons.map((button) => button.action),
    }))
      inputs.set(move.action, { name: move.action, move });
  }
  const taps = Array.from({ length: TAP_ROWS }, (_, index): ReachInput => {
    const y = (((index + TAP_ROWS / 2) % TAP_ROWS) + 0.5) / TAP_ROWS;
    return { name: `taps at ${Math.round(y * 100)}% height`, move: { kind: 'tap', x: 0.5, y } };
  });
  return [...sorted(inputs), ...taps];
}

export type ReachRun = {
  way: ReachWay;
  verdict: 'pass' | 'fail' | 'inconclusive';
  reason: string;
  /** Inputs that changed the picture, and how often. */
  answered: Record<string, number>;
  /** Declared inputs that never changed anything, or were never on the screen. */
  silent: string[];
  stills: string[];
  seconds: number;
};

/** A dead screen fails; otherwise every way has to have been played, or the whole run says nothing. */
export function reachVerdict(runs: readonly ReachRun[]): ReachRun['verdict'] {
  if (runs.some((run) => run.verdict === 'fail')) return 'fail';
  return runs.length && runs.every((run) => run.verdict === 'pass') ? 'pass' : 'inconclusive';
}

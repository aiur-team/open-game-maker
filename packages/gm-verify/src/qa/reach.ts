/** The pure half of `gm qa reach`: the inputs one way of playing has, and whether a screen answered them. */
import { controlActions, type BotMove } from './playtest.js';

export const REACH_RESULT = 'reach.json';
/** Average brightness of a coarse grid of the game's picture, 0 to 255. */
export type Grid = readonly number[];
export const GRID = { columns: 48, rows: 32 } as const;

/** A cell has answered when it leaves the range it moved in by itself by more than this. */
const CELL_MARGIN = 6;
/** So many cells have to answer: a moved focus frame or one letter is a few cells, noise is one or two. */
const CELLS = 4;

/** How the picture moved by itself, without any input: the lowest and highest value of every cell. */
export type Idle = { low: number[]; high: number[] };

export function idleRange(grids: readonly Grid[]): Idle {
  const first = grids[0];
  if (!first) throw new Error('idleRange needs a picture');
  return {
    low: first.map((_, cell) => Math.min(...grids.map((grid) => grid[cell]!))),
    high: first.map((_, cell) => Math.max(...grids.map((grid) => grid[cell]!))),
  };
}

/** Did the picture leave the range it moves in by itself? */
export function answered(idle: Idle, grid: Grid): boolean {
  let cells = 0;
  for (const [cell, value] of grid.entries())
    if (value < idle.low[cell]! - CELL_MARGIN || value > idle.high[cell]! + CELL_MARGIN) cells += 1;
  return cells >= CELLS;
}

export type ReachInput = { name: string; move: BotMove };
export type ReachWay = 'keyboard' | 'touch';

/** Confirm first (most screens want it), then directions, then the rest; Back last, because it undoes progress. */
function order(name: string): number {
  if (/confirm|start|^yes/i.test(name)) return 0;
  if (/\.(left|right|up|down)$|stick/i.test(name)) return 1;
  return /back|cancel|menu|pause|quit/i.test(name) ? 3 : 2;
}

const sorted = (inputs: ReachInput[]) => inputs.sort((a, b) => order(a.name) - order(b.name));

/** One key per action: the first the manifest binds. */
export function keyboardInputs(bindings: Record<string, string> | undefined): ReachInput[] {
  const byAction = new Map<string, string>();
  for (const [key, action] of Object.entries(bindings ?? {})) if (!byAction.has(action)) byAction.set(action, key);
  return sorted([...byAction].map(([action, key]) => ({ name: `${action} (${key})`, move: { kind: 'key', key } })));
}

type ControlSet = { stick?: string; secondStick?: string; secondStickTap?: string; buttons?: { action: string }[] };

/** Points of the picture a thumb tries when no button helps: menus that are tapped directly. */
const TAPS = [0.2, 0.35, 0.5, 0.65, 0.8].flatMap((y) => [0.25, 0.5, 0.75].map((x) => ({ x, y })));

/** Every stick direction and button of every control set the host can draw for the game, then taps on the picture. */
export function touchInputs(sets: readonly ControlSet[]): ReachInput[] {
  const inputs = new Map<string, ReachInput>();
  for (const { stick, buttons = [], ...second } of sets) {
    if (stick)
      for (const [direction, dx, dy] of [
        ['down', 0, 1],
        ['up', 0, -1],
        ['right', 1, 0],
        ['left', -1, 0],
      ] as const) {
        const name = `${stick}.${direction}`;
        inputs.set(name, { name, move: { kind: 'stick', stick, dx, dy } });
      }
    for (const move of controlActions({ ...second, buttons: buttons.map((button) => button.action) }))
      inputs.set(move.action, { name: move.action, move });
  }
  const taps = TAPS.map(({ x, y }): ReachInput => ({ name: `tap ${x},${y}`, move: { kind: 'tap', x, y } }));
  return [...sorted([...inputs.values()]), ...taps];
}

export type ReachRun = {
  way: ReachWay;
  verdict: 'pass' | 'fail' | 'inconclusive';
  reason: string;
  /** Inputs that changed the picture, and how often. */
  answered: Record<string, number>;
  /** Inputs that never changed anything, or were never on the screen. */
  silent: string[];
  stills: string[];
  seconds: number;
};

/** The run's exit: a dead screen fails, a run that never got to play proves nothing. */
export function reachVerdict(runs: readonly ReachRun[]): ReachRun['verdict'] {
  if (runs.some((run) => run.verdict === 'fail')) return 'fail';
  return !runs.length || runs.some((run) => run.verdict === 'inconclusive') ? 'inconclusive' : 'pass';
}

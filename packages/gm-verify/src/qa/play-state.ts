import { changedCells, type Grid } from './reach.js';

/** One sample of the game's own state: the shell's replay keyframe (`__ogmHost.game.captureReplay`). */
export type StateSample = { tick: number; state: unknown };

/**
 * State fields the input changed that no idle sample changed, and the game ticks each side covered. `still`: no field
 * changed between the idle samples either, as with a game that reports its save as its state.
 */
export type StateInputChange = { novel: string[]; idleTicks: number; inputTicks: number; still?: true };

function stateLeaves(value: unknown, path: string, out: Map<string, string>): Map<string, string> {
  if (value !== null && typeof value === 'object')
    for (const [key, child] of Object.entries(value)) stateLeaves(child, path ? `${path}.${key}` : key, out);
  else out.set(path, JSON.stringify(value));
  return out;
}

function changedLeaves(a: unknown, b: unknown): string[] {
  const [left, right] = [stateLeaves(a, '', new Map()), stateLeaves(b, '', new Map())];
  return [...new Set([...left.keys(), ...right.keys()])].filter((path) => left.get(path) !== right.get(path));
}

/** An imported game reports no state, or its save as one string: neither says whether the player moved. */
const namesFields = (state: unknown) => [...stateLeaves(state, '', new Map()).keys()].some(Boolean);

/**
 * Which state fields one input changed that the game never changed by itself. A frame diff cannot tell a puzzle piece
 * shifting one column from the same piece dropping a row, or from a mascot's idle animation beside a small board
 * (Blobs in landscape, #2143); the game's state can: a drop changes the piece's row in the idle samples too, the key
 * changes its column. `idle` runs oldest first and ends with the sample taken just before the input. Null leaves the
 * verdict to the picture alone: too few idle samples, or a state that names nothing.
 */
export function stateInputChange(idle: readonly StateSample[], after: StateSample): StateInputChange | null {
  const before = idle.at(-1);
  if (!before || idle.length < 2 || !namesFields(after.state)) return null;
  const seen = new Set<string>();
  for (let index = 1; index < idle.length; index += 1)
    for (const path of changedLeaves(idle[index - 1]!.state, idle[index]!.state)) seen.add(path);
  return {
    novel: changedLeaves(before.state, after.state).filter((path) => !seen.has(path)),
    idleTicks: before.tick - idle[0]!.tick,
    inputTicks: after.tick - before.tick,
    ...(seen.size ? {} : { still: true as const }),
  };
}

/** What the state did around one press: fields that changed before it, and fields that changed only with it. */
export type PressAnswer = { quiet: string[]; answered: string[] };

export function pressAnswer(idle: readonly StateSample[], after: StateSample): PressAnswer {
  const quiet = idle.slice(1).flatMap((sample, index) => changedLeaves(idle[index]!.state, sample.state));
  return { quiet: [...new Set(quiet)], answered: stateInputChange(idle, after)?.novel ?? [] };
}

const SUSPECTS = 3;
const TESTS = 7;
const HITS = 5;
/** The stick is judged by itself first: a button after it may open a menu. */
const GROUP = 4;

/**
 * Finds a field of the game's state that answers the controls. A change right after a press proves nothing: a piece
 * lands in that moment, or one of twenty villagers turns round. So a sweep over all controls only names suspects, and
 * then each suspect is tested with new presses of the controls that seemed to move it: 5 of 7 have to. Several controls
 * take turns, because whoever holds left stands at the wall and moves no more.
 */
export class StateSearch<Control> {
  readonly #hits = new Map<string, Set<Control>>();
  readonly #score = new Map<string, number>();

  /** One sweep and the tests after it: the controls that move the game, or undefined. `press` gives undefined when it could not press or see. */
  async sweep(
    controls: readonly Control[],
    press: (control: Control) => Promise<PressAnswer | undefined>,
  ): Promise<Control[] | undefined> {
    for (let from = 0; from < controls.length; from += GROUP) {
      const movers = await this.#group(controls.slice(from, from + GROUP), press);
      if (movers) return movers;
    }
    return undefined;
  }

  async #group(
    controls: readonly Control[],
    press: (control: Control) => Promise<PressAnswer | undefined>,
  ): Promise<Control[] | undefined> {
    for (const control of controls) {
      const { quiet, answered } = (await press(control)) ?? { quiet: [], answered: [] };
      for (const field of quiet) this.#score.set(field, (this.#score.get(field) ?? 0) - 1);
      for (const field of answered) {
        this.#score.set(field, (this.#score.get(field) ?? 0) + 1);
        this.#hits.set(field, (this.#hits.get(field) ?? new Set()).add(control));
      }
    }
    const suspects = [...this.#hits].sort(([a], [b]) => this.#score.get(b)! - this.#score.get(a)!);
    for (const [field, movers] of suspects.slice(0, SUSPECTS)) {
      const turns = [...movers];
      let hits = 0;
      /* A press that could not be seen, as in a round that ended meanwhile, is no test either way; so many may be. */
      for (
        let test = 0, tries = 0;
        test < TESTS && hits < HITS && test - hits <= TESTS - HITS && tries < 2 * TESTS;
        tries += 1
      ) {
        const answer = await press(turns[test % turns.length]!);
        if (!answer) continue;
        test += 1;
        if (answer.answered.includes(field)) hits += 1;
      }
      if (hits >= HITS) return turns;
    }
    return undefined;
  }
}

/** A pause menu or a dialogue covers more of the picture than this; a highlight that moves in one, less. */
export const SCREEN_SHARE = 0.03;
/** So few cells change in a picture that stands still. */
const STILL_CELLS = 8;

const moved = (grids: readonly Grid[]): number => changedCells(grids.slice(0, 1), grids.slice(-1));

/**
 * What two presses of the same button say about it, with the picture before them and after each. `closed`: the second
 * press brought the old picture back, so the first had opened a screen over the game. `froze`: the game stood still as
 * soon as the button was pressed, as behind a menu. `same`: the second press did little more. Play goes on to a third
 * picture instead.
 */
export function secondPress(
  idle: readonly Grid[],
  first: readonly Grid[],
  second: readonly Grid[],
): 'play' | 'closed' | 'froze' | 'same' {
  const half = changedCells(idle, first) / 2;
  if (changedCells(idle, second) < half) return 'closed';
  if (first.length > 1 && moved(idle) >= SCREEN_SHARE * idle[0]!.length && moved(first) < STILL_CELLS) return 'froze';
  return changedCells(first, second) < half ? 'same' : 'play';
}

/**
 * How much a second press changed, although `secondPress` took the first for one that opened a screen: a prompt such as
 * "A: NEXT" answers with another page or lets play go on, where a list of controls stands still or closes. 0 when it did
 * nothing a list would not do. The caller compares it with a wait of the same length.
 */
export function promptAnswer(
  what: ReturnType<typeof secondPress>,
  idle: readonly Grid[],
  first: readonly Grid[],
  second: readonly Grid[],
): number {
  if (what !== 'closed') return changedCells(first, second);
  /* The old picture is back but for a mark, as after a blow. In a picture that lives, the mark may be anything. */
  return moved(idle) < STILL_CELLS ? changedCells(idle, second) : 0;
}

/** Whether one more press brought the screen back that the first press had opened: a button that only opens and closes it. */
export const screenBack = (first: readonly Grid[], second: readonly Grid[], third: readonly Grid[]): boolean =>
  /* Where the game went on by itself in between, the screen lies over another picture, and stands still again. */
  moved(second) >= STILL_CELLS ? moved(third) < STILL_CELLS : changedCells(first, third) < STILL_CELLS;

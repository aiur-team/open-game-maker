import { pressCounts } from './input-check.js';
import { changedCells, type Grid } from './reach.js';

/** One sample of the game's own state, from the shell (`__ogmHost.game.captureState`). */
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

/** Every field of a state with its value as JSON. */
export const fieldValues = (state: unknown): Map<string, string> => stateLeaves(state, '', new Map());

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

/** After so many presses and as many looks without one, the share of pairs in which the press changed more. */
export type Bar = readonly (readonly [looks: number, share: number])[];
/** A field of the state changed or it did not; how much of a picture that moves by itself changed says less. */
export const STATE_BAR: Bar = [
  [5, 1],
  [6, 0.91],
  [8, 0.87],
  [10, 0.84],
  [12, 0.79],
];
export const PICTURE_BAR: Bar = [
  [8, 0.98],
  [12, 0.9],
];

/** How much changed in looks with a press and in looks without one. */
class Looks {
  readonly #pressed: number[] = [];
  readonly #waited: number[] = [];
  #seen = 0;
  #share = 0;

  /** `level`: the share below which a control is given up after three pairs. Presses that do nothing win half of them. */
  constructor(
    readonly bar: Bar,
    readonly level: number,
  ) {}

  /** So far the presses changed more nearly every time: with more time they may well stand out. */
  get ahead(): boolean {
    return this.#seen > 0 && this.#share >= 0.9;
  }

  /** Adds a look. True once the presses stand out, false once they can't any more. */
  add(press: boolean, changed: number): boolean | undefined {
    (press ? this.#pressed : this.#waited).push(changed);
    const looks = Math.min(this.#pressed.length, this.#waited.length);
    if (looks === this.#seen) return undefined;
    this.#seen = looks;
    let won = 0;
    for (const mine of this.#pressed.slice(0, looks))
      for (const other of this.#waited.slice(0, looks)) won += mine > other ? 1 : mine === other ? 0.5 : 0;
    this.#share = won / looks ** 2;
    const needed = this.bar.find((step) => step[0] === looks)?.[1];
    if (needed !== undefined && this.#share >= needed) return true;
    /* Nobody spends the time of a dozen looks on a control that is not even ahead in the first ones. */
    if (looks >= 3 && this.#share < this.level) return false;
    /* So far behind that the looks to come would all have to go its way. */
    const [last, share] = this.bar.at(-1)!;
    return won + last ** 2 - looks ** 2 < share * last ** 2 ? false : undefined;
  }
}

/**
 * Whether presses stand out from looks without a press, in turns: what a game does by itself comes as often in both, be it
 * a light that blinks, a piece that lands or a picture full of motion. All looks are new ones, since those that raised
 * the suspicion were picked for it. `look` gives how much changed, or undefined when it could not press or see.
 * Undefined when the time ran out while the presses were ahead.
 */
export async function standsOut(
  look: (press: boolean) => Promise<number | undefined>,
  bar: Bar,
  over: () => boolean = () => false,
): Promise<boolean | undefined> {
  const looks = new Looks(bar, 0.65);
  let press = true;
  for (let tries = 0; tries < 4 * bar.at(-1)![0] && !over(); tries += 1) {
    const changed = await look(press);
    if (changed === undefined) continue;
    const verdict = looks.add(press, changed);
    if (verdict !== undefined) return verdict;
    press = !press;
  }
  return looks.ahead ? undefined : false;
}

const SUSPECTS = 3;
const TESTS = 4;
const HITS = 3;
/** The stick is judged by itself first: a button after it may open a menu. */
const GROUP = 4;

type Press<Control> = (control?: Control) => Promise<PressAnswer | undefined>;
type Suspect<Control> = { field: string; movers: Control[]; hits: Control[]; misses: number; looks: Looks };

/** The control that some suspect needs and that waited longest: whoever holds left stands at the wall and moves no more. */
function next<Control>(order: Control[], suspects: readonly Suspect<Control>[]): Control {
  const control = order.find((one) => suspects.some(({ movers }) => movers.includes(one)))!;
  order.push(...order.splice(order.indexOf(control), 1));
  return control;
}

/**
 * Finds a field of the game's state that answers the controls. A change right after a press proves nothing: a piece
 * lands in that moment, or one of twenty villagers turns round. So a sweep over all controls only names suspects, and
 * then each suspect is tested with new presses of the controls that seemed to move it: 3 of 4 have to. The field that is left has to stand out
 * from looks without a press.
 */
export class StateSearch<Control> {
  readonly #hits = new Map<string, Set<Control>>();
  readonly #score = new Map<string, number>();
  /** Whether a field answered most of the first presses in the last sweep: another sweep is worth more than a look at the picture. */
  close = false;
  /** Whether the time ran out while presses of some control were ahead of looks without one. */
  ahead = false;

  /** One sweep and the tests after it: the controls that move the game, or undefined, as once the time is `over`. `press` only looks when it gets no control, and gives undefined when it could not press or see. */
  async sweep(
    controls: readonly Control[],
    press: Press<Control>,
    over: () => boolean = () => false,
  ): Promise<Control[] | undefined> {
    this.close = this.ahead = false;
    for (let from = 0; from < controls.length && !over(); from += GROUP) {
      const movers = await this.#group(controls.slice(from, from + GROUP), press, over);
      if (movers) return movers;
    }
    return undefined;
  }

  async #group(
    controls: readonly Control[],
    press: Press<Control>,
    over: () => boolean,
  ): Promise<Control[] | undefined> {
    for (const control of controls) {
      if (over()) return undefined;
      const { quiet, answered } = (await press(control)) ?? { quiet: [], answered: [] };
      for (const field of quiet) this.#score.set(field, (this.#score.get(field) ?? 0) - 1);
      for (const field of answered) {
        this.#score.set(field, (this.#score.get(field) ?? 0) + 1);
        this.#hits.set(field, (this.#hits.get(field) ?? new Set()).add(control));
      }
    }
    const suspects = [...this.#hits]
      .sort(([a], [b]) => this.#score.get(b)! - this.#score.get(a)!)
      .slice(0, SUSPECTS)
      .map(([field, movers]) => ({
        field,
        movers: [...movers],
        hits: [] as Control[],
        misses: 0,
        looks: new Looks(STATE_BAR, 0.5),
      }));
    const tested = await this.#test(suspects, press, over);
    if (!tested.length) return undefined;
    this.close = true;
    return this.#standOut(tested, press, over);
  }

  /** The suspects that new presses of the controls that seemed to move them move again: 3 of 4 have to. */
  async #test(suspects: Suspect<Control>[], press: Press<Control>, over: () => boolean): Promise<Suspect<Control>[]> {
    const order = [...new Set(suspects.flatMap(({ movers }) => movers))];
    const open = () => suspects.filter(({ hits, misses }) => hits.length < HITS && misses <= TESTS - HITS);
    /* A press that could not be seen, as in a round that ended meanwhile, is no test either way; so many may be. */
    for (let tries = 0; open().length && tries < 2 * TESTS * SUSPECTS && !over(); tries += 1) {
      const control = next(order, open());
      const answer = await press(control);
      if (!answer) continue;
      for (const suspect of open()) {
        if (!suspect.movers.includes(control)) continue;
        if (answer.answered.includes(suspect.field)) suspect.hits.push(control);
        else suspect.misses += 1;
      }
    }
    /* A control that missed was no more than there when the field changed by itself. */
    return suspects
      .filter(({ hits }) => hits.length >= HITS)
      .map((suspect) => ({ ...suspect, movers: [...new Set(suspect.hits)] }));
  }

  /** The controls of the first suspect that stands out from looks without a press. All are judged by the same looks. */
  async #standOut(
    suspects: Suspect<Control>[],
    press: Press<Control>,
    over: () => boolean,
  ): Promise<Control[] | undefined> {
    const order = [...new Set(suspects.flatMap(({ movers }) => movers))];
    let left = suspects;
    let pressed = true;
    for (let tries = 0; left.length && tries < 4 * SUSPECTS * STATE_BAR.at(-1)![0] && !over(); tries += 1) {
      const control = pressed ? next(order, left) : undefined;
      const answer = await press(control);
      if (!answer) continue;
      const lost = new Set<Suspect<Control>>();
      for (const suspect of left) {
        if (control !== undefined && !suspect.movers.includes(control)) continue;
        const verdict = suspect.looks.add(pressed, Number(answer.answered.includes(suspect.field)));
        if (verdict) return suspect.movers;
        if (verdict === false) lost.add(suspect);
      }
      left = left.filter((suspect) => !lost.has(suspect));
      pressed = !pressed;
    }
    this.ahead = left.some(({ looks }) => looks.ahead);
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

/** The fewest waits, and the fewest presses that changed the picture more than every one of them, to prove controls together. */
const STILL_LOOKS = 10;
/** How likely dead controls may do that by chance. */
const CHANCE = 1e-3;

/**
 * In a game that stands still until a press, a control may answer a few times and then stand at a wall. The presses of all
 * controls that changed the picture more than every wait are the proof, together: were the controls dead, the looks that
 * changed most would be presses and waits in any order.
 */
export class JointProof {
  #waits = 0;
  #stirred = 0;
  #mostWaited = 0;
  readonly #presses: { name: string; changed: number }[] = [];

  waited(changed: number): void {
    this.#waits += 1;
    if (pressCounts(changed, 0)) this.#stirred += 1;
    this.#mostWaited = Math.max(this.#mostWaited, changed);
  }

  pressed(name: string, changed: number): void {
    this.#presses.push({ name, changed });
  }

  /** Whether the picture often changes by itself as much as a press has to. */
  stirs(): boolean {
    return this.#stirred * 4 > this.#waits;
  }

  /** The controls that answered, once chance does not explain it. */
  answers(): string | undefined {
    const presses = this.#presses.length;
    const answers = this.#presses.filter(({ changed }) => changed > this.#mostWaited);
    if (this.#waits < STILL_LOOKS || answers.length < STILL_LOOKS) return undefined;
    const chance = answers.reduce((all, _, drawn) => (all * (presses - drawn)) / (presses + this.#waits - drawn), 1);
    return chance > CHANCE ? undefined : [...new Set(answers.map(({ name }) => name))].join(' and ');
  }
}

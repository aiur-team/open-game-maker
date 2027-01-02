/** Whether a control changes only the fields of the game's state that `inputs.changes` names (#4896). */
import { ALONE, byChance, NOTHING } from './each-control.js';
import { fieldValues, type StateSample } from './play-state.js';

/** A field that changed, with both values as JSON; undefined where it was not there. */
export type Change = { path: string; from: string | undefined; to: string | undefined };
/** What the state did in one look. */
export type StateLook = {
  /** Every field the state has. */
  has: Set<string>;
  /** What changed before the press. */
  quiet: Set<string>;
  /** What changed between the moment before the press and the one after it. */
  changed: Change[];
};

/** The name without the numbers of lists: a board has hundreds of cells, and chance changes one of them easily. */
const fieldName = (path: string): string =>
  path
    .split('.')
    .filter((part) => !/^\d+$/u.test(part))
    .join('.') || path;
const namesOf = (paths: Iterable<string>): Set<string> => new Set([...paths].map(fieldName));

/** Whether one of these names is this field, or something it lies in. */
const covers = (names: readonly string[], path: string): boolean =>
  names.some((name) => [path, fieldName(path)].some((one) => one === name || one.startsWith(`${name}.`)));

/** A rounding is no change. */
const same = (from = '', to = ''): boolean => {
  const [left, right] = [Number.parseFloat(from), Number.parseFloat(to)];
  return from === to || Math.abs(left - right) <= 1e-6 * Math.max(1, Math.abs(left), Math.abs(right));
};

function changes(before: unknown, after: unknown): Change[] {
  const [left, right] = [fieldValues(before), fieldValues(after)];
  const found = [...new Set([...left.keys(), ...right.keys()])]
    .map((path) => ({ path, from: left.get(path), to: right.get(path) }))
    .filter(({ from, to }) => !same(from, to));
  /* A target that was null and now has an id: its fields say so. */
  const parents = new Set(
    found.flatMap(({ path }) => [...path.matchAll(/\./gu)].map(({ index }) => path.slice(0, index))),
  );
  return found.filter(({ path }) => !parents.has(path));
}

/** Undefined where the game reported no state with fields. */
export function stateLook(idle: readonly StateSample[], after: StateSample): StateLook | undefined {
  const before = idle.at(-1);
  const has = new Set([...fieldValues(after.state).keys()].filter(Boolean));
  if (!before || idle.length < 2 || !has.size) return undefined;
  const quiet = idle.slice(1).flatMap((sample, index) => changes(idle[index]!.state, sample.state));
  return { has, quiet: new Set(quiet.map(({ path }) => path)), changed: changes(before.state, after.state) };
}

/** So many presses have to be judged before a control counts as checked. */
const JUDGED = 4;
/** A field changed by this share of the presses or more comes with the control, not only now and then. */
const SHARE = 0.4;
/** One hit in so many presses is worth pressing on for. */
const WORTH = 0.2;
/** What changes by itself in this share of the looks or less is an event, such as a piece that lands. */
const RARE = 0.5;
/** Chance explains a change so badly that a person should know of it, though it is no fault. */
const DOUBT = 0.01;

type Extra = { name: string; change: Change; chance: number; hits: number; of: number };
/** What changed in one look, by path and by name. */
type Seen = { paths: Set<string>; names: Set<string> };

const LONG = 40;
/** Both values, of long ones the part where they differ. */
function fromTo(from = 'nothing', to = 'nothing'): string {
  let at = 0;
  while (at < from.length && from[at] === to[at]) at += 1;
  const start = Math.max(0, at - LONG / 2);
  const part = (value: string) =>
    value.length > LONG
      ? `${start ? '...' : ''}${value.slice(start, start + LONG)}${value.length > start + LONG ? '...' : ''}`
      : value;
  return `from ${part(from)} to ${part(to)}`;
}

/** One of many fields changes by chance more easily than the one that was asked for. */
const surer = (extras: readonly Extra[], chance: number): Extra[] =>
  extras.filter((extra) => extra.chance * extras.length <= chance);
/** As sure as a control is proven. */
const faulty = (extras: readonly Extra[]): Extra[] =>
  surer(extras, ALONE.chance).filter(({ hits, of }) => hits >= SHARE * of);

export class SideEffects {
  /** What changed together without a press. */
  readonly #alone: Seen[] = [];
  /** In how many of those looks each name changed. */
  readonly #times = new Map<string, number>();
  readonly #waits: StateLook[] = [];
  readonly #presses = new Map<string, (StateLook & { seen: Seen })[]>();
  readonly #has = new Set<string>();

  add(control: string | undefined, look: StateLook): void {
    for (const path of look.has) this.#has.add(path);
    for (const { path } of look.changed) this.#has.add(path);
    const paths = new Set([...look.quiet, ...look.changed.map(({ path }) => path)]);
    const all = { paths, names: namesOf(paths) };
    if (control === undefined) this.#waits.push(look);
    else this.#presses.set(control, [...(this.#presses.get(control) ?? []), { ...look, seen: all }]);
    const alone = control === undefined ? all : { paths: look.quiet, names: namesOf(look.quiet) };
    this.#alone.push(alone);
    for (const name of alone.names) this.#times.set(name, (this.#times.get(name) ?? 0) + 1);
  }

  /** A clock changes with everything, so it says nothing of what else happened. */
  #rare(name: string): boolean {
    return (this.#times.get(name) ?? 0) <= RARE * this.#alone.length;
  }

  /**
   * The names in a look that the game changed by itself: a piece that lands brings a new one, which starts in another
   * column. So most of the rare fields that came with one without a press have to come with it here too. One that came
   * alone has to be the very same field: the computer's player moves all the time, and yours does not.
   */
  #byItself(extra: Map<string, Change>, { names }: Seen): Set<string> {
    const found = new Set<string>();
    for (const event of this.#alone) {
      const came = [...event.names].filter((name) => this.#rare(name));
      const here = came.filter((name) => names.has(name)).length;
      for (const [name, { path }] of extra) {
        if (!event.names.has(name)) continue;
        const own = this.#rare(name) ? 1 : 0;
        if (came.length === own ? event.paths.has(path) : (here - own) * 2 > came.length - own) found.add(name);
      }
    }
    return found;
  }

  /**
   * The fields that the presses of a control changed and that it may not change, the surest first. A press that the game's
   * own doing fell into says nothing, unless `all` count.
   */
  #extras(control: string, may: readonly string[], all = false): Extra[] {
    const extra = ({ changed, quiet }: StateLook) =>
      new Map(
        changed
          .filter(({ path }) => !quiet.has(path) && !covers(may, path))
          .map((change) => [fieldName(change.path), change]),
      );
    const presses = (this.#presses.get(control) ?? []).map((look) => {
      const changed = extra(look);
      return { changed, own: all ? new Set<string>() : this.#byItself(changed, look.seen) };
    });
    const waits = this.#waits.map(extra);
    const names = new Set(presses.flatMap(({ changed }) => [...changed.keys()]));
    return [...names]
      .flatMap((name) => {
        const judged = presses.filter(({ own }) => !own.has(name));
        const hits = judged.flatMap(({ changed }) => changed.get(name) ?? []);
        if (!hits.length) return [];
        const changed = hits.length + waits.filter((wait) => wait.has(name)).length;
        const chance = byChance(hits.length, judged.length, changed, judged.length + waits.length);
        return [{ name, change: hits[0]!, chance, hits: hits.length, of: judged.length }];
      })
      .sort((a, b) => a.chance - b.chance);
  }

  /** Whether more presses of this control may show that it changes something else. */
  suspects(control: string, may: readonly string[]): boolean {
    const extras = this.#extras(control, may);
    return !faulty(extras).length && surer(extras, NOTHING).some(({ hits, of }) => hits >= WORTH * of);
  }

  /** What is wrong with the control, in words. */
  fault(control: string, may: readonly string[]): string | undefined {
    const sure = faulty(this.#extras(control, may)).slice(0, 3);
    if (!sure.length) return undefined;
    const said = sure.map(({ change: { path, from, to } }) => `${path} ${fromTo(from, to)}`);
    const names = sure.map(({ name }) => name);
    return `"${control}" also changed ${said.join(', ')}: make it change only ${may.join(', ')}, or add ${names.join(', ')} to inputs.changes`;
  }

  /** What it may change beside that, where only a person can tell. */
  doubt(control: string, may: readonly string[]): string | undefined {
    const [most] = surer(this.#extras(control, may, true), DOUBT);
    if (!most) return undefined;
    const why = this.#times.has(most.name) ? 'but perhaps by itself' : 'too few to be sure';
    return `"${control}" may also change ${most.name}: it changed with ${most.hits} of ${most.of} presses, ${why}`;
  }

  /** Why this control is not checked, or undefined. */
  unchecked(control: string): string | undefined {
    if (!this.#has.size) return 'the game reports no state';
    return (this.#presses.get(control)?.length ?? 0) < JUDGED ? 'too few presses in play to tell' : undefined;
  }

  /** The names that are no field of any state so far. */
  unknown(may: readonly string[]): string[] {
    return this.#has.size ? may.filter((name) => ![...this.#has].some((path) => covers([name], path))) : [];
  }
}

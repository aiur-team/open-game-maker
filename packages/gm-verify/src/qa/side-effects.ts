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
export const fieldName = (path: string): string =>
  path
    .split('.')
    .filter((part) => !/^\d+$/u.test(part))
    .join('.') || path;

/** Whether one of these names is this field, or something it lies in. */
const covers = (names: readonly string[], path: string): boolean =>
  names.some((name) => [path, fieldName(path)].some((one) => one === name || one.startsWith(`${name}.`)));

function changes(before: unknown, after: unknown): Change[] {
  const [left, right] = [fieldValues(before), fieldValues(after)];
  return [...new Set([...left.keys(), ...right.keys()])]
    .filter((path) => left.get(path) !== right.get(path))
    .map((path) => ({ path, from: left.get(path), to: right.get(path) }));
}

/** Undefined where the game reported no state with fields. */
export function stateLook(idle: readonly StateSample[], after: StateSample): StateLook | undefined {
  const before = idle.at(-1);
  const has = new Set([...fieldValues(after.state).keys()].filter(Boolean));
  if (!before || idle.length < 2 || !has.size) return undefined;
  const quiet = idle.slice(1).flatMap((sample, index) => changes(idle[index]!.state, sample.state));
  return { has, quiet: new Set(quiet.map(({ path }) => fieldName(path))), changed: changes(before.state, after.state) };
}

/** So many presses have to be judged before a control counts as checked. */
const JUDGED = 4;
/** A field changed by this share of the presses or more comes with the control, not only now and then. */
const SHARE = 0.4;
/** One hit in so many presses is worth pressing on for. */
const WORTH = 0.2;
/** So often a control that seems to change more than it may is pressed. */
const MOST_PRESSES = 20;
/** What changes by itself in this share of the looks or less is an event, such as a piece that lands. */
const RARE = 0.5;

/** Chance explains a change so badly that a person should know of it, though it is no fault. */
const DOUBT = 0.01;

type Extra = { name: string; change: Change; chance: number; hits: number; of: number };
const value = (json = 'nothing'): string => (json.length > 40 ? `${json.slice(0, 40)}...` : json);

export class SideEffects {
  /** What changed together without a press. */
  readonly #alone: Set<string>[] = [];
  readonly #times = new Map<string, number>();
  readonly #waits: StateLook[] = [];
  readonly #presses = new Map<string, StateLook[]>();
  readonly #has = new Set<string>();

  add(control: string | undefined, look: StateLook): void {
    for (const path of look.has) this.#has.add(path);
    for (const { path } of look.changed) this.#has.add(path);
    if (control === undefined) this.#waits.push(look);
    else this.#presses.set(control, [...(this.#presses.get(control) ?? []), look]);
    const alone = control === undefined ? this.#all(look) : look.quiet;
    this.#alone.push(alone);
    for (const name of alone) this.#times.set(name, (this.#times.get(name) ?? 0) + 1);
  }

  #all({ quiet, changed }: StateLook): Set<string> {
    return new Set([...quiet, ...changed.map(({ path }) => fieldName(path))]);
  }

  /**
   * Whether the game did the same by itself in this look: a piece that lands brings a new one, which starts in another
   * column. So most of the rare fields that came with this one without a press have to come with it here too.
   */
  #byItself(name: string, look: StateLook): boolean {
    const now = this.#all(look);
    return this.#alone.some((event) => {
      if (!event.has(name)) return false;
      const came = [...event].filter((other) => other !== name && this.#rare(other));
      return !came.length || came.filter((other) => now.has(other)).length * 2 > came.length;
    });
  }

  /** A clock changes with everything, so it says nothing of what else happened. */
  #rare(name: string): boolean {
    return this.#times.get(name)! <= RARE * this.#alone.length;
  }

  /**
   * The fields that the presses of a control changed and that it may not change, the surest first. A press that the game's
   * own doing fell into says nothing, unless `all` count.
   */
  #extras(control: string, may: readonly string[], all = false): Extra[] {
    const extra = (look: StateLook) =>
      new Map(
        look.changed
          .filter(({ path }) => !covers(may, path) && !look.quiet.has(fieldName(path)))
          .map((change) => [fieldName(change.path), change]),
      );
    const presses = (this.#presses.get(control) ?? []).map((look) => ({ look, extra: extra(look) }));
    const waits = this.#waits.map(extra);
    const names = new Set(presses.flatMap((press) => [...press.extra.keys()]));
    return [...names]
      .flatMap((name) => {
        const judged = presses.filter((press) => all || !press.extra.has(name) || !this.#byItself(name, press.look));
        const hits = judged.flatMap((press) => press.extra.get(name) ?? []);
        if (!hits.length) return [];
        const changed = hits.length + waits.filter((wait) => wait.has(name)).length;
        const chance = byChance(hits.length, judged.length, changed, judged.length + waits.length);
        return [{ name, change: hits[0]!, chance, hits: hits.length, of: judged.length }];
      })
      .sort((a, b) => a.chance - b.chance);
  }

  /** Whether more presses of this control may show that it changes something else. */
  suspects(control: string, may: readonly string[]): boolean {
    if ((this.#presses.get(control)?.length ?? 0) >= MOST_PRESSES) return false;
    return (
      !this.fault(control, may) &&
      this.#extras(control, may).some(({ chance, hits, of }) => chance <= NOTHING && hits >= WORTH * of)
    );
  }

  /** One of many fields changes by chance more easily than the one that was asked for. */
  #sure(extras: readonly Extra[], chance = ALONE.chance): Extra[] {
    return extras.filter((extra) => extra.chance * extras.length <= chance);
  }

  /** What is wrong with the control, in words; as sure as a control is proven. */
  fault(control: string, may: readonly string[]): string | undefined {
    const sure = this.#sure(this.#extras(control, may)).filter(({ hits, of }) => hits >= SHARE * of);
    if (!sure.length) return undefined;
    const said = sure
      .slice(0, 3)
      .map(({ change: { path, from, to } }) => `${path} from ${value(from)} to ${value(to)}`);
    const names = sure.slice(0, 3).map(({ name }) => name);
    return `"${control}" also changed ${said.join(', ')}: make it change only ${may.join(', ')}, or add ${names.join(', ')} to inputs.changes`;
  }

  /** What it may change beside that, where only a person can tell it from what the game does by itself. */
  doubt(control: string, may: readonly string[]): string | undefined {
    const [most] = this.#sure(this.#extras(control, may, true), DOUBT);
    return (
      most &&
      `"${control}" may also change ${most.name}: it changed with ${most.hits} of ${most.of} presses, but perhaps by itself`
    );
  }

  /** Why this control is not checked, or undefined. */
  unchecked(control: string, may: readonly string[]): string | undefined {
    if (!this.#has.size) return 'the game reports no state';
    if ((this.#presses.get(control)?.length ?? 0) < JUDGED) return 'too few presses in play to tell';
    const strange = may.filter((name) => ![...this.#has].some((path) => covers([name], path)));
    return strange.length ? `the game's state never had ${strange.join(', ')}` : undefined;
  }
}

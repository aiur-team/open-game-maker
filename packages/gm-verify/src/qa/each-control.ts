/** Whether one control by itself changes the game, judged against looks without a press that all controls share (#4896). */

/** What a look with a press or without one showed. */
export type Look = {
  /** Fields of the game's state that changed in it and not in the samples before it. */
  fields: readonly string[];
  /** How much of the picture changed for good. */
  cells: number;
  /** Play was over after it: a menu, another screen or the end of the round. */
  left: boolean;
};

/** How likely a control that does nothing may seem to answer by chance, and after how many presses it is given up. */
export type Bar = { chance: number; presses: number };
export const ALONE: Bar = { chance: 2e-4, presses: 8 };
/** For one that has to answer in a fresh round too, where time is short: what misses early leaves its time to the next. */
export const AT_FIRST: Bar = { chance: 1e-3, presses: 3 };
/** A control whose answers chance explains at least this well, after so many presses, does nothing. */
export const NOTHING = 0.25;
/** After so many presses a control that answers only now and then is left open. */
const MOST_PRESSES = 20;
/** In brief rounds a control leads out of play when it does after nearly every press, of so many at least. */
const LEADS_OUT = { share: 0.9, presses: 10 };
/** After so many looks that the end of a round cut off, a control is left open. */
const MOST_CUT = 40;
/** The picture changes by itself when it does in more than this share of the looks without a press. */
const STIRS = 0.25;
/** So few cells say nothing where the picture stirs. */
const STILL_CELLS = 8;
/** Names of answers that no field of a game's state can have. */
const LEFT = '\0left';
const PICTURE = '\0picture';

/** The chance that `hits` or more of all `all` answers fall on the presses, if presses and waits answer alike. */
export function byChance(hits: number, presses: number, all: number, looks: number): number {
  /* The looks that answered, drawn one by one: how likely so many of them are presses. */
  let ways = new Map([[0, 1]]);
  for (let drawn = 0; drawn < all; drawn += 1) {
    const next = new Map<number, number>();
    for (const [pressed, chance] of ways) {
      const press = (presses - pressed) / (looks - drawn);
      next.set(pressed + 1, (next.get(pressed + 1) ?? 0) + chance * press);
      next.set(pressed, (next.get(pressed) ?? 0) + chance * (1 - press));
    }
    ways = next;
  }
  return [...ways].reduce((sum, [pressed, chance]) => sum + (pressed >= hits ? chance : 0), 0);
}

export type Verdict = 'proven' | 'nothing' | 'unclear' | undefined;

/** Keeps the looks of all controls, and says of each whether it changes the game. */
export class EachControl {
  readonly #waits: Look[];
  readonly #presses = new Map<string, Look[]>();

  /** `waits`: looks without a press from before. */
  constructor(waits: readonly Look[] = []) {
    this.#waits = [...waits];
  }

  /** Adds a look after a press of this control, or one without a press. */
  add(name: string | undefined, look: Look): void {
    if (name === undefined) this.#waits.push(look);
    else this.#presses.set(name, [...(this.#presses.get(name) ?? []), look]);
  }

  /** Whether the picture often changes by itself as much as a press has to. */
  get stirs(): boolean {
    return this.#waits.filter(({ cells }) => cells >= STILL_CELLS).length > STIRS * this.#waits.length;
  }

  /** Whether anything at all often changes without a press. */
  get busy(): boolean {
    const changed = this.#waits.filter(({ fields, cells, left }) => left || fields.length || cells >= STILL_CELLS);
    return changed.length > STIRS * this.#waits.length;
  }

  /** In brief rounds: whether nearly every press led out of play, much more often than the rounds end by themselves. */
  #leadsOut(presses: readonly Look[], chance: number): boolean {
    const out = (looks: readonly Look[]) => looks.filter(({ left }) => left).length;
    const hits = out(presses);
    if (presses.length < LEADS_OUT.presses || hits < LEADS_OUT.share * presses.length) return false;
    const all = hits + out(this.#waits);
    return byChance(hits, presses.length, all, presses.length + this.#waits.length) <= chance;
  }

  /** How well chance explains what came after the presses of this control. */
  #chance(presses: readonly Look[], waits: readonly Look[]): number {
    const most = Math.max(0, ...waits.map(({ cells }) => cells));
    const answers = ({ fields, cells, left }: Look) => [
      ...fields,
      ...(left ? [LEFT] : []),
      /* The fade of a round that ended is no answer. */
      ...(!left && cells > most ? [PICTURE] : []),
    ];
    const after = presses.map(answers);
    const without = waits.map(answers);
    const kinds = new Set(after.flat());
    const count = (looks: readonly string[][], kind: string) => looks.filter((look) => look.includes(kind)).length;
    let least = 1;
    for (const kind of kinds) {
      const hits = count(after, kind);
      least = Math.min(least, byChance(hits, after.length, hits + count(without, kind), after.length + without.length));
    }
    /* One of many kinds of answer comes by chance more easily than the one that was asked for. */
    return Math.min(1, least * Math.max(1, kinds.size));
  }

  /**
   * What the looks so far say of a control; undefined when it needs more of them. Where rounds are `brief`, a look that
   * the end of one cut off says nothing: which look that is depends on how long the ones before it took, so it may well
   * be the same control every time. Only one that leads out nearly always, as a pause button does, is proven by that.
   */
  verdict(name: string, brief = false, bar = ALONE): Verdict {
    const whole = (looks: readonly Look[]) => (brief ? looks.filter(({ left }) => !left) : looks);
    const all = this.#presses.get(name) ?? [];
    const presses = whole(all);
    const chance = this.#chance(presses, whole(this.#waits));
    if (chance <= bar.chance || (brief && this.#leadsOut(all, bar.chance))) return 'proven';
    if (presses.length >= bar.presses && chance >= NOTHING) return 'nothing';
    return presses.length >= MOST_PRESSES || all.length >= MOST_CUT ? 'unclear' : undefined;
  }
}

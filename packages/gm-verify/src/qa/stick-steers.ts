import { numbersIn } from './stick-follow.js';

/** Pushes of the first series, and how many more of them the number it picks has to follow than not. */
const PICK = { pushes: 16, ahead: 6 };
/** Pushes that change the number in the second series, and how many of them it has to follow: by chance 1 in 5000 does. */
const PROOF = { pushes: 20, followed: 18 };
/** So often the two series are made, which leaves chance less than 1 in 1000. */
const SERIES = 3;

type Seen = { right: number; wrong: number; places: Set<number> };

/**
 * Whether some number in a game's state goes the way of pushes to the right and to the left in random order, as the
 * column of a falling piece does. A first series only picks the number that follows best, as among many numbers one
 * always does. A second one, in a new order, has to prove that one. A push that leaves it as it is, as while a piece
 * lands or at a wall, says nothing and is left out; when most are, nothing is proven.
 */
export class StickSteers {
  /** The way of the next push. */
  way: 1 | -1;
  #series = 1;
  #pushes = 0;
  #seen = new Map<string, Seen>();
  #picked?: string;
  #proven?: string;

  constructor(readonly random: () => number = Math.random) {
    this.way = this.#turn();
  }

  push(before: unknown, after: unknown): void {
    const from = numbersIn(before);
    for (const [path, value] of numbersIn(after)) {
      const step = this.way * (value - from.get(path)!);
      if (!step || Number.isNaN(step) || (this.#picked !== undefined && path !== this.#picked)) continue;
      const seen = this.#seen.get(path) ?? { right: 0, wrong: 0, places: new Set() };
      if (step > 0) seen.right += 1;
      else seen.wrong += 1;
      seen.places.add(value).add(from.get(path)!);
      this.#seen.set(path, seen);
    }
    this.#pushes += 1;
    this.way = this.#turn();
    if (this.#picked === undefined) this.#pick();
    else this.#prove(this.#picked);
  }

  /** What proves the stick, once something does. */
  get proof(): string | undefined {
    return this.#proven;
  }

  get over(): boolean {
    return this.#series > SERIES;
  }

  #turn(): 1 | -1 {
    return this.random() < 0.5 ? 1 : -1;
  }

  #start(picked?: string): void {
    this.#picked = picked;
    this.#pushes = 0;
    this.#seen = new Map();
    if (picked === undefined) this.#series += 1;
  }

  #pick(): void {
    if (this.#pushes < PICK.pushes) return;
    const [best] = [...this.#seen]
      /* One that only jumps between two values is the side somebody looks to, or a highlight. */
      .filter(([, { right, wrong, places }]) => right - wrong >= PICK.ahead && places.size > 2)
      .sort(([, a], [, b]) => b.right - b.wrong - (a.right - a.wrong));
    this.#start(best?.[0]);
  }

  #prove(path: string): void {
    const { right, wrong, places } = this.#seen.get(path) ?? { right: 0, wrong: 0, places: new Set() };
    const counted = right + wrong;
    const leftOut = this.#pushes - counted;
    if (counted === PROOF.pushes && right >= PROOF.followed && places.size > 2)
      this.#proven = `in ${right} of ${counted} pushes in random order${leftOut ? `, ${leftOut} more changed nothing` : ''}`;
    else if (counted - right > PROOF.pushes - PROOF.followed || leftOut > PROOF.pushes || counted === PROOF.pushes)
      this.#start();
  }
}

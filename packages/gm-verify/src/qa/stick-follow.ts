/** Every number in a game's state, by its path. */
export function numbersIn(value: unknown, path = ''): Map<string, number> {
  if (typeof value === 'number') return new Map([[path, value]]);
  if (typeof value !== 'object' || value === null) return new Map();
  return new Map(Object.entries(value).flatMap(([key, child]) => [...numbersIn(child, `${path}.${key}`)]));
}

/** Where the player's own figure stands, as a game reports it: `hero.x`, `player.position.z`, `players.0.x`. */
export const heroPlace = (path: string): boolean => /\.(?:hero|player)s?\.(?:.*\.)?[xyz]$/iu.test(path);

/** The same, also where a game counts its axes, or reports players as the SDK does: `players.0.position.0`, `entities.p0.p.0`. */
export const playerPlace = (path: string): boolean =>
  /\.(?:hero|player)[^.]*\.(?:.*\.)?(?:[xyz]|[0-2])$|\.entities\.[^.]+\.p\.[0-2]$/iu.test(path);

/** Whether a game reports a hero at all, be it none at this moment, as on a card between two lives. */
export const reportsHero = (state: unknown): boolean =>
  typeof state === 'object' &&
  state !== null &&
  Object.entries(state).some(([key, value]) => /^(?:hero|player)s?$/iu.test(key) || reportsHero(value));

/**
 * Finds the number in a game's state that goes up and down with the stick, pushed right and left in turn: a hero's
 * place. A push needs no look without one, so it can judge a game in which a hero who stands still is soon dead, and it
 * goes on in his next life.
 */
export class StickFollow {
  pushes = 0;
  /** In how many pushes since `from` any number that counts changed. */
  moves = 0;
  /**
   * The way of the next push: always the other one, also in the next life. Were each life's first push to the right, a
   * hero who is carried right as a life begins, and dies before the second push, would seem to follow.
   */
  next: 1 | -1 = 1;
  #last = new Map<string, number>();
  readonly #row = new Map<string, number>();
  readonly #places = new Map<string, Set<number>>();
  /** What a number did in each push to the right and to the left: up (1), down (-1) or nothing (0). */
  readonly #steps = new Map<string, { right: number[]; left: number[] }>();

  constructor(
    /** So many pushes in a row a number has to follow: by chance one in 2^needed does. */
    readonly needed: number,
    /** The numbers that count. */
    readonly counts: (path: string) => boolean = () => true,
  ) {}

  /** The numbers of a state that count. */
  placesIn(state: unknown): Map<string, number> {
    return new Map([...numbersIn(state)].filter(([path]) => this.counts(path)));
  }

  /** The state before the first push, or before the first one of the next life. False when no number in it counts. */
  from(state: unknown): boolean {
    this.moves = 0;
    this.#last = this.placesIn(state);
    for (const [path, value] of this.#last) this.#place(path, value);
    return this.#last.size > 0;
  }

  /** The state after a push to the right (1) or the left (-1); it counts only when it went the `next` way. Gives the numbers that followed every push since they last did not. */
  push(way: 1 | -1, state: unknown): string[] {
    const now = this.placesIn(state);
    if (way !== this.next) {
      this.#last = now;
      return this.#following();
    }
    this.pushes += 1;
    this.next = way > 0 ? -1 : 1;
    if ([...now].some(([path, value]) => value !== this.#last.get(path))) this.moves += 1;
    for (const path of new Set([...now.keys(), ...this.#row.keys()])) {
      const step = way * (now.get(path)! - this.#last.get(path)!);
      this.#row.set(path, step > 0 ? (this.#row.get(path) ?? 0) + 1 : 0);
      const steps = this.#steps.get(path) ?? { right: [], left: [] };
      steps[way > 0 ? 'right' : 'left'].push(Math.sign(step) || 0);
      this.#steps.set(path, steps);
      /* Where it stood before the row began says nothing about the row. */
      if (step > 0) this.#place(path, now.get(path)!);
      else this.#places.set(path, new Set(now.has(path) ? [now.get(path)!] : []));
    }
    this.#last = now;
    return this.#following();
  }

  #following(): string[] {
    return [...this.#row].filter(([, row]) => row > 0).map(([path]) => path);
  }

  #place(path: string, value: number): void {
    this.#places.set(path, (this.#places.get(path) ?? new Set()).add(value));
  }

  /** The number that followed. A menu's highlight only jumps between two lines and back; a hero stands somewhere new. */
  get followed(): string | undefined {
    return [...this.#row].find(([path, row]) => row >= this.needed && this.#places.get(path)!.size > 2)?.[0];
  }

  /**
   * How well some number followed at best, whichever way it counts: its share of the pushes to the right or of those to
   * the left, the lower of the two. One that only ever goes right follows none to the left.
   */
  get share(): number {
    const share = (steps: number[], to: number) => steps.filter((step) => step === to).length / (steps.length || 1);
    return Math.max(
      0,
      ...[...this.#steps.values()].flatMap(({ right, left }) =>
        [1, -1].map((to) => Math.min(share(right, to), share(left, to))),
      ),
    );
  }
}

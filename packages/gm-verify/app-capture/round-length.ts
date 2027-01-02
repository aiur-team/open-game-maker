import { BRIEF, CLOSE_MS, ROUND_OVER_MS, type Started } from './play-terms';

/** How long the rounds of a game last, as far as the looks at it can tell. */
export class RoundLength {
  #from = Date.now();
  /** When the game was last seen in play. */
  #seen = this.#from;
  /** The last round that ended without a press being the cause, once one did: until a look noticed its end. */
  lasted?: number;
  /** So long that round was seen in play. */
  #seenMs = 0;

  constructor(player: Started) {
    const inPlay = player.inPlay.bind(player);
    player.inPlay = async () => {
      const asked = Date.now();
      const plays = await inPlay();
      if (plays) this.#seen = Math.max(this.#seen, asked);
      return plays;
    };
  }

  start(at = Date.now()): void {
    this.#from = this.#seen = at;
  }

  end(lasted = this.soFar): void {
    this.lasted = lasted;
    this.#seenMs = this.#seen - this.#from;
  }

  get soFar(): number {
    return Date.now() - this.#from;
  }

  /** How long play may be gone before the round counts as over. */
  get patienceMs(): number {
    return this.lasted === undefined ? ROUND_OVER_MS : CLOSE_MS;
  }

  get brief(): boolean {
    return this.lasted !== undefined && this.lasted < BRIEF.roundMs;
  }

  /** Whether it may have been brief: a slow machine notices the end late, which makes a round seem longer (#5418). */
  get maybeBrief(): boolean {
    return this.lasted !== undefined && this.#seenMs < BRIEF.roundMs;
  }
}

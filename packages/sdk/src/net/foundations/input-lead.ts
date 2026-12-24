import { STEP_MS } from '../../core/clock.js';
import { MAX_ADAPTIVE_DELAY_TICKS } from './input-timing.js';

/** How much faster a match runs until it is level with its players again. */
const PACE = 1.2;
/** So many ticks of everybody's input must be here first: running into the next wait helps nobody. */
const READY_TICKS = 3;

/**
 * The input a seat gives while the match waits for somebody else's (#3742).
 *
 * A wait holds the match, not the player: his presses are stamped on the ticks that follow, and sent. So he is then
 * more ticks ahead of the match than the delay asks for. The match runs a little faster until that is used up, and in
 * that time takes one sample less now and then, because a sample is a piece of the player's time and not of the match's.
 */
export class InputLead {
  private surplus = 0;
  private owed = 0;
  private heldMs = 0;
  private delay = 0;

  /** One sample for each step of the `ms` that the match stood still. */
  whileHeld(ms: number, sample: () => void): void {
    this.heldMs += ms;
    for (; this.heldMs >= STEP_MS; this.heldMs -= STEP_MS) sample();
  }

  /** Whether there is room for one more sample `ahead` ticks past the match. A longer wait stops the player too. */
  hasRoom(ahead: number): boolean {
    return ahead < MAX_ADAPTIVE_DELAY_TICKS;
  }

  /**
   * How many samples this step takes, `ahead` being how far the newest one is past the step before it. When the
   * delay gets shorter, what it lost goes at once. A sample is only left out while it `repeats` the last one, or a press
   * would be lost.
   */
  samples(ahead: number, delay: number, repeats: () => boolean): number {
    const shortened = Math.max(0, this.delay - delay);
    this.delay = delay;
    this.surplus = Math.max(0, ahead - delay);
    if (this.surplus === 0) {
      this.owed = 0;
      return delay - ahead + 1;
    }
    this.owed += shortened + (shortened > 0 ? 0 : 1 - 1 / PACE);
    if (this.owed < 1 || !repeats()) return 1;
    this.owed -= 1;
    this.surplus -= 1;
    return 0;
  }

  /** `heard` tells whether the others' input is here for the tick so many ahead. */
  pace(heard: (ticks: number) => boolean): number {
    return this.surplus > 0 && heard(READY_TICKS) ? PACE : 1;
  }
}

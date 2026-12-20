/**
 * How far ahead this seat stamps its own input, and how long it has waited for another seat's (#3379).
 *
 * A tick runs only once every seat's input for it is here, so a link slower than the input delay would hold every
 * tick. Each wait therefore lengthens this seat's own delay a little, which gives the other seats its input sooner,
 * and a long smooth run shortens it again. The delay only moves the hold; agreement never depends on its value.
 */
export const MAX_ADAPTIVE_DELAY_TICKS = 30;
export const ASK_AGAIN_AFTER_MS = 500;
const GROWTH_PER_WAIT = 6;
const SHRINK_AFTER_TICKS = 120;

export class InputWait {
  private current: number;
  private waitingSince: number | undefined;
  private grown = 0;
  private smoothTicks = 0;
  private waitCount = 0;

  constructor(private readonly minimum: number) {
    this.current = minimum;
  }

  get delayTicks(): number {
    return this.current;
  }

  get waits(): number {
    return this.waitCount;
  }

  /** A tick could not run. True once the input has been missing long enough to ask its seat for it again. */
  blocked(nowMs: number): boolean {
    if (this.waitingSince === undefined) {
      this.waitingSince = nowMs;
      this.waitCount += 1;
      this.grown = 0;
    }
    this.smoothTicks = 0;
    if (this.grown < GROWTH_PER_WAIT && this.current < MAX_ADAPTIVE_DELAY_TICKS) {
      this.grown += 1;
      this.current += 1;
    }
    return nowMs - this.waitingSince >= ASK_AGAIN_AFTER_MS;
  }

  /** A tick ran. `spare` says the delay can lose a tick now without losing a press or causing a wait. */
  stepped(spare: () => boolean): void {
    this.waitingSince = undefined;
    this.smoothTicks += 1;
    if (this.current <= this.minimum || this.smoothTicks < SHRINK_AFTER_TICKS || !spare()) return;
    this.smoothTicks = 0;
    this.current -= 1;
  }
}

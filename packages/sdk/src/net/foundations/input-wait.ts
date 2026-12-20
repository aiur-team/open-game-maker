/**
 * How long this seat has waited for another seat's input (#3379). A tick runs only once every seat's input for it is
 * here; `input-timing.ts` keeps these waits rare.
 */
export const ASK_AGAIN_AFTER_MS = 500;

export class InputWait {
  private waitingSince: number | undefined;
  private waitCount = 0;

  get waits(): number {
    return this.waitCount;
  }

  /** When the current wait began, if a tick is held right now. */
  get since(): number | undefined {
    return this.waitingSince;
  }

  /** A tick could not run. True once the input has been missing long enough to ask its seat for it again. */
  blocked(nowMs: number): boolean {
    if (this.waitingSince === undefined) {
      this.waitingSince = nowMs;
      this.waitCount += 1;
    }
    return nowMs - this.waitingSince >= ASK_AGAIN_AFTER_MS;
  }

  stepped(): void {
    this.waitingSince = undefined;
  }
}

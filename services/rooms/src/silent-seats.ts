/**
 * Finds the seats of a running per-seat match that stay connected but stopped playing (#3379).
 *
 * A tick runs only once every seat's input is there, so a frozen page whose socket still answers would hold the match
 * for good. A running game always sends something: its input, or a request for the input it waits for.
 */
export class SilentSeats {
  private readonly aliveUntil = new Map<string, number>();

  /** `firstMs` is the time a page gets to load before its first message, `silentMs` the longest gap after it. */
  constructor(
    private readonly firstMs: number,
    private readonly silentMs: number,
  ) {}

  heard(userId: string, now: number): void {
    this.aliveUntil.set(userId, now + this.silentMs);
  }

  /** A join: the new page has to load the game again. */
  joined(userId: string): void {
    this.aliveUntil.delete(userId);
  }

  /** The users to send away now. A match that is not running expects nothing, and starts over when it runs again. */
  overdue(userIds: readonly string[], running: boolean, now: number): string[] {
    if (!running) this.aliveUntil.clear();
    return userIds.filter((userId) => {
      const until = this.aliveUntil.get(userId);
      if (until === undefined) this.aliveUntil.set(userId, now + this.firstMs);
      return until !== undefined && now > until;
    });
  }
}

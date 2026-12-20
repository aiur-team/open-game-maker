/**
 * Finds the seats of a running per-seat match that stay connected but stopped playing (#3379).
 *
 * A tick runs only once every seat's input is there, so a frozen page whose socket still answers would hold the match
 * for good. A running game always sends something: its input, or a request for the input it waits for. The page around
 * a dead game connects again by itself, so only the game's own message counts as coming back.
 */
export class SilentSeats {
  private readonly aliveUntil = new Map<string, number>();
  private readonly away = new Set<string>();

  /** `firstMs` is the time a page gets to load before its first message, `silentMs` the longest gap after it. */
  constructor(
    private readonly firstMs: number,
    private readonly silentMs: number,
  ) {}

  /** True when this message brings a user back that was sent away. */
  heard(userId: string, now: number): boolean {
    this.aliveUntil.set(userId, now + this.silentMs);
    return this.away.delete(userId);
  }

  /** A join: the new page has to load the game again. */
  joined(userId: string): void {
    this.aliveUntil.delete(userId);
  }

  /** Sent away, and the game has not spoken since, whether or not its page is connected again. */
  isAway(userId: string): boolean {
    return this.away.has(userId);
  }

  /** A new match expects nothing from before it. */
  restart(): void {
    this.aliveUntil.clear();
    this.away.clear();
  }

  /** The users to send away now. A match that is not running expects nothing, and starts over when it runs again. */
  overdue(userIds: readonly string[], running: boolean, now: number): string[] {
    if (!running) this.aliveUntil.clear();
    const gone = userIds.filter((userId) => {
      const until = this.aliveUntil.get(userId);
      if (until === undefined) this.aliveUntil.set(userId, now + this.firstMs);
      return until !== undefined && now > until;
    });
    for (const userId of gone) this.away.add(userId);
    return gone;
  }
}

import { type RoomTimings, shortWaitMs } from './lifecycle.js';

/**
 * Finds the seats of a running per-seat match that stay connected but stopped playing (#3379).
 *
 * A tick runs only once every seat's input is there, so a frozen page whose socket still answers would hold the match
 * for good. A running game always sends something: its input, or a request for the input it waits for. The page around
 * a dead game connects again by itself, so only the game's own message counts as coming back.
 *
 * Long before that a seat is late (#3881): no tick can run without its input, so the match stops in a clear pause. It
 * still counts as silent from its last message on.
 */
export class SilentSeats {
  private readonly aliveUntil = new Map<string, number>();
  private readonly away = new Set<string>();
  private readonly heardAt = new Map<string, number>();
  private readonly late = new Set<string>();
  private ran = false;

  /** The time a page gets to load before its first message. */
  private readonly firstMs: number;
  /** The longest gap after it. */
  private readonly silentMs: number;
  /** The gap from which on the match stops and waits. */
  private readonly lateMs: number;

  constructor(timings: RoomTimings) {
    this.silentMs = timings.seatSilentSec * 1_000;
    this.firstMs = Math.max(shortWaitMs(timings), this.silentMs);
    this.lateMs = timings.seatLateSec * 1_000;
  }

  /** True when this message brings a user back that was sent away. */
  heard(userId: string, now: number): boolean {
    this.aliveUntil.set(userId, now + this.silentMs);
    this.heardAt.set(userId, now);
    return this.away.delete(userId);
  }

  /** The match had stopped for this user, who is heard again. */
  backInTime(userId: string): void {
    this.late.delete(userId);
  }

  /** A join: the new page has to load the game again. */
  joined(userId: string): void {
    this.aliveUntil.delete(userId);
    this.heardAt.delete(userId);
    this.late.delete(userId);
  }

  /** Sent away, and the game has not spoken since, whether or not its page is connected again. */
  isAway(userId: string): boolean {
    return this.away.has(userId);
  }

  /** A match is over, and the next one expects nothing from before it. Returns whom it had stopped for. */
  restart(): string[] {
    const late = [...this.late];
    for (const map of [this.aliveUntil, this.away, this.heardAt, this.late]) map.clear();
    return late;
  }

  /**
   * `gone`: the users to send away now. `late`: those the match has to stop for. In a pause only the pages that still
   * have to reach the common stop (`awaited`) owe the room a word, and for all others the time starts anew with the match.
   */
  check(userIds: readonly string[], running: boolean, awaited: readonly string[], now: number) {
    if (!running)
      for (const userId of [...this.aliveUntil.keys()]) if (!this.late.has(userId)) this.aliveUntil.delete(userId);
    const gone = userIds.filter((userId) => {
      const until = this.aliveUntil.get(userId);
      if (until === undefined) this.aliveUntil.set(userId, now + this.firstMs);
      return until !== undefined && now > until;
    });
    for (const userId of gone) {
      this.away.add(userId);
      this.late.delete(userId);
    }
    const owing = running ? userIds : awaited;
    const begins = running && !this.ran;
    this.ran = running;
    for (const userId of this.heardAt.keys()) if (begins || !owing.includes(userId)) this.heardAt.set(userId, now);
    // Somebody never heard yet may still be loading.
    const late = owing.filter(
      (userId) =>
        !this.late.has(userId) && !gone.includes(userId) && now - (this.heardAt.get(userId) ?? now) > this.lateMs,
    );
    return { gone, late };
  }

  /** The match has stopped for this user, who has not been heard since. */
  isLate(userId: string): boolean {
    return this.late.has(userId);
  }

  /** The match stops for this user, until `backInTime`. */
  markLate(userId: string): void {
    this.late.add(userId);
  }
}

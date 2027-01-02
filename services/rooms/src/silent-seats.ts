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

  /** True when the match had stopped for this user, who is heard again. */
  backInTime(userId: string): boolean {
    return this.late.delete(userId);
  }

  /** A join: the new page has to load the game again. */
  joined(userId: string): void {
    this.forget(userId);
    this.late.delete(userId);
  }

  /** Sent away, and the game has not spoken since, whether or not its page is connected again. */
  isAway(userId: string): boolean {
    return this.away.has(userId);
  }

  /** A new match expects nothing from before it. */
  restart(): void {
    this.aliveUntil.clear();
    this.away.clear();
    this.heardAt.clear();
    this.late.clear();
  }

  /** The users a running match stops for now. Somebody never heard yet may still be loading. */
  overdueForPause(userIds: readonly string[], now: number): string[] {
    const quiet = userIds.filter((userId) => now - (this.heardAt.get(userId) ?? now) > this.lateMs);
    for (const userId of quiet) this.late.add(userId);
    return quiet;
  }

  /** The users to send away now. A match that is not running expects nothing, and starts over when it runs again. */
  overdue(userIds: readonly string[], running: boolean, now: number): string[] {
    if (!running) for (const userId of [...this.aliveUntil.keys()]) if (!this.late.has(userId)) this.forget(userId);
    const gone = userIds.filter((userId) => {
      const until = this.aliveUntil.get(userId);
      if (until === undefined) this.aliveUntil.set(userId, now + this.firstMs);
      return until !== undefined && now > until;
    });
    for (const userId of gone) this.away.add(userId);
    return gone;
  }

  private forget(userId: string): void {
    this.aliveUntil.delete(userId);
    this.heardAt.delete(userId);
  }
}

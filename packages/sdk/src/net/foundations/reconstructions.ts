/**
 * What a seat reconstructed for every other seat at each publish tick, kept so a published slice that arrives after
 * its tick can be compared with the reconstruction it would replace. Restoring an older slice that was already right
 * would undo every input stepped since, and so would one that disagrees: that one only shows that a repair is needed.
 */

const HISTORY_TICKS = 120;

/** A `net.state` message: what `seat` publishes about its own board, `to` one recipient if the game has a `view`. */
export interface SeatState {
  epoch: string;
  seat: number;
  seq: number;
  tick: number;
  to?: number;
  data: string;
}

export class Reconstructions {
  private readonly held = new Map<number, Map<number, unknown>>();

  constructor(private readonly capture: (seat: number) => unknown) {}

  /** Captures each seat's slice JSON-normalised, the same shape a received slice has after decoding. */
  record(tick: number, seats: readonly { seat: number }[]): void {
    for (const { seat } of seats) {
      let held: unknown;
      try {
        held = JSON.parse(JSON.stringify(this.capture(seat)) ?? 'null') as unknown;
      } catch {
        continue; // the publish path reports a slice that cannot be encoded; a missing entry just never matches
      }
      if (held === null) continue;
      const ticks = this.held.get(seat) ?? new Map<number, unknown>();
      ticks.set(tick, held);
      for (const key of ticks.keys()) if (key < tick - HISTORY_TICKS) ticks.delete(key);
      this.held.set(seat, ticks);
    }
  }

  /** True when this seat already held `published` for `seat` at `tick`; unknown ticks never match. */
  matches(seat: number, tick: number, published: unknown): boolean {
    const ticks = this.held.get(seat);
    return ticks !== undefined && ticks.has(tick) && covers(ticks.get(tick), published);
  }

  clear(): void {
    this.held.clear();
  }
}

/** Every key the published slice carries equals the held one; a field `view` redacted is simply absent. */
export function covers(held: unknown, published: unknown): boolean {
  if (typeof published !== 'object' || published === null) return held === published;
  if (typeof held !== 'object' || held === null) return false;
  if (Array.isArray(published)) {
    return (
      Array.isArray(held) &&
      held.length === published.length &&
      published.every((value, index) => covers(held[index], value))
    );
  }
  const record = held as Record<string, unknown>;
  return Object.entries(published).every(([key, value]) => covers(record[key], value));
}

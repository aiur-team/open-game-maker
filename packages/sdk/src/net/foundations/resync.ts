import type { MultiplayerHooksV2, Snapshot } from '@ogm/contracts';

import type { RecoveryScope } from './recovery.js';
import type { Streams, StreamsState } from './streams.js';
import type { InputRings, StampedFrame } from './tick-inputs.js';

/**
 * The hold a seat keeps while it waits for a copy of the state it got wrong (#3379).
 *
 * A snapshot is only right on the tick it was taken. The seat stops where it noticed, the answering seat captures on
 * that tick or a later one, and the seat steps up to exactly that tick before it restores.
 */
export const RESYNC_TIMEOUT_MS = 3_000;

export interface Wanted {
  scope: RecoveryScope;
  seat?: number;
}

/** The shared slice, and in a whole copy every seat's slice, the input sent past its tick and the public streams. */
export type MatchSnapshot = Snapshot & {
  match?: {
    seats: { seat: number; snapshot: Snapshot }[];
    inputs: StampedFrame[];
    streams: StreamsState | undefined;
  };
};

/**
 * The whole match after `tick`, for a seat that must take it over. A shared answer is the one state payload that is
 * deliberately not filtered (D-N5-4): a filtered shared truth would give two recipients two different worlds while the
 * checksum still compared them. The per-seat slices are other seats' owned state, so a game with `view` ships none and
 * the requester keeps its own reconstruction (§3.9 limit 5); after a reload it has lost its own board for good.
 */
export function captureMatch(
  hooks: MultiplayerHooksV2,
  seats: readonly { seat: number }[],
  rings: InputRings,
  streams: Streams | undefined,
  tick: number,
): MatchSnapshot | undefined {
  const shared = hooks.capture?.({});
  if (!shared) return undefined;
  const slices = (hooks.view ? [] : seats).flatMap(({ seat }) => {
    const snapshot = hooks.capture?.({ seat });
    return snapshot ? [{ seat, snapshot }] : [];
  });
  // A seat that left repeats its last frame, so that one belongs to the match as much as the frames still to come.
  const last = seats.flatMap(({ seat }) => rings.lastAtOrBefore(seat, tick) ?? []);
  return { ...shared, match: { seats: slices, inputs: [...last, ...rings.after(tick)], streams: streams?.snapshot() } };
}

export interface StateCopy {
  tick: number;
  scope: RecoveryScope;
  seat?: number;
  snapshot: MatchSnapshot;
}

export class Resync {
  private readonly wanted = new Map<string, Wanted>();
  private copies: StateCopy[] = [];
  /** Seats whose board was repaired since the checksums last disagreed. */
  private readonly repaired = new Set<number>();
  private holdTick = 0;
  private heldSince = 0;

  want(scope: RecoveryScope, seat: number | undefined, tick: number, nowMs: number): void {
    if (this.wanted.size === 0) {
      this.holdTick = tick;
      this.heldSince = nowMs;
    }
    this.wanted.set(key(scope, seat), { scope, seat });
  }

  /** What no checksum covers can differ on every page for good, so without a new disagreement one repair is enough. */
  mayRepair(seat: number): boolean {
    return !this.repaired.has(seat);
  }

  disagreed(): void {
    this.repaired.clear();
  }

  wants(scope: RecoveryScope, seat?: number): boolean {
    return this.wanted.has(key(scope, seat));
  }

  /** What is still unanswered when `nextTick` may not run yet; empty when it may. Gives up after the timeout. */
  holding(nextTick: number, nowMs: number): readonly Wanted[] {
    if (nextTick <= this.holdTick || this.wanted.size === 0) return [];
    if (nowMs - this.heldSince >= RESYNC_TIMEOUT_MS) {
      this.release();
      return [];
    }
    return [...this.wanted.values()];
  }

  /** Keeps a copy from a later tick and lets the seat step up to it. */
  keep(copy: StateCopy): void {
    this.copies.push(copy);
    this.holdTick = Math.max(this.holdTick, copy.tick);
  }

  /** The copies due at `tick`, removed. */
  due(tick: number): StateCopy[] {
    const due = this.copies.filter((copy) => copy.tick <= tick);
    if (due.length > 0) this.copies = this.copies.filter((copy) => copy.tick > tick);
    return due;
  }

  /** A shared answer carries every seat, so it settles everything; a seat's answer settles that seat. */
  settle(scope: RecoveryScope, seat?: number): void {
    if (scope === 'shared') this.wanted.clear();
    else this.wanted.delete(key(scope, seat));
    if (scope === 'seat' && seat !== undefined) this.repaired.add(seat);
    // Another copy of what was just restored would only be one more repair.
    this.copies = scope === 'shared' ? [] : this.copies.filter((copy) => copy.scope !== scope || copy.seat !== seat);
  }

  clear(): void {
    this.release();
    this.repaired.clear();
  }

  private release(): void {
    this.wanted.clear();
    this.copies = [];
    this.holdTick = 0;
  }
}

function key(scope: RecoveryScope, seat?: number): string {
  return `${scope}:${seat ?? ''}`;
}

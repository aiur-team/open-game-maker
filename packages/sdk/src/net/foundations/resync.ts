import type { Snapshot } from '@ogm/contracts';

import type { RecoveryScope } from './recovery.js';
import type { StreamsState } from './streams.js';
import type { StampedFrame } from './tick-inputs.js';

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

export interface StateCopy {
  tick: number;
  scope: RecoveryScope;
  seat?: number;
  snapshot: MatchSnapshot;
}

export class Resync {
  private readonly wanted = new Map<string, Wanted>();
  private copies: StateCopy[] = [];
  private holdTick = 0;
  private heldSince = 0;

  want(scope: RecoveryScope, seat: number | undefined, tick: number, nowMs: number): void {
    if (this.wanted.size === 0) {
      this.holdTick = tick;
      this.heldSince = nowMs;
    }
    this.wanted.set(key(scope, seat), { scope, seat });
  }

  wants(scope: RecoveryScope, seat?: number): boolean {
    return this.wanted.has(key(scope, seat));
  }

  /** What is still unanswered when `nextTick` may not run yet; empty when it may. Gives up after the timeout. */
  holding(nextTick: number, nowMs: number): readonly Wanted[] {
    if (nextTick <= this.holdTick || this.wanted.size === 0) return [];
    if (nowMs - this.heldSince >= RESYNC_TIMEOUT_MS) {
      this.clear();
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
  }

  clear(): void {
    this.wanted.clear();
    this.copies = [];
    this.holdTick = 0;
  }
}

function key(scope: RecoveryScope, seat?: number): string {
  return `${scope}:${seat ?? ''}`;
}

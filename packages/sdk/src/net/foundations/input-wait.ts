import type { NetSeat } from '@ogm/contracts';

/**
 * How long this seat has waited for another seat's input (#3379). A tick runs only once every seat's input for it is
 * here; `input-timing.ts` keeps these waits rare.
 */
export const ASK_AGAIN_AFTER_MS = 500;
/** Show a subtle loading ring only after this wait; shorter pauses stay invisible (#3881). */
export const WAIT_RING_AFTER_MS = 300;
/** Name the late player(s) once a wait lasts at least this long (#3881). */
export const WAIT_LABEL_AFTER_MS = 1_000;

/** Read-only view of whom a held per-seat match is waiting for and since when. */
export interface NetWaiting {
  /** Missing or offline seat indices holding the next tick, in ascending order. */
  readonly seats: readonly number[];
  /** Milliseconds since the current wait began (`now() - sinceMs`). */
  readonly waitingMs: number;
  /** Clock timestamp (from the controller's `now()`) when the current wait began. */
  readonly sinceMs: number;
}

/** What a waiting indicator should show, decided from the shared timing thresholds. */
export interface WaitDisplay {
  readonly ring: boolean;
  readonly label: string | null;
}

const NO_DISPLAY: WaitDisplay = Object.freeze({ ring: false, label: null });
const RING_ONLY: WaitDisplay = Object.freeze({ ring: true, label: null });

export function formatWaitingLabel(
  waitingSeats: readonly number[],
  seats: readonly Pick<NetSeat, 'seat' | 'name'>[] = [],
): string {
  const names = waitingSeats.map(
    (seat) => seats.find((entry) => entry.seat === seat)?.name.trim() || `Player ${seat + 1}`,
  );
  if (names.length === 0) return '';
  if (names.length === 1) return `Waiting for ${names[0]}`;
  if (names.length === 2) return `Waiting for ${names[0]} and ${names[1]}`;
  return `Waiting for ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Maps a `gm.net.waiting` value and seat table to the shared ring/label thresholds. */
export function describeWaiting(
  waiting: NetWaiting | null,
  seats: readonly Pick<NetSeat, 'seat' | 'name'>[] = [],
): WaitDisplay {
  if (!waiting || waiting.seats.length === 0 || waiting.waitingMs < WAIT_RING_AFTER_MS) return NO_DISPLAY;
  if (waiting.waitingMs < WAIT_LABEL_AFTER_MS) return RING_ONLY;
  return { ring: true, label: formatWaitingLabel(waiting.seats, seats) };
}

export class InputWait {
  private waitingSince: number | undefined;
  private waitCount = 0;
  private heldSince: number | undefined;
  private heldSeats: readonly number[] = [];

  get waits(): number {
    return this.waitCount;
  }

  /** When the current input wait began, if a tick is held for missing input right now. */
  get since(): number | undefined {
    return this.waitingSince;
  }

  /** A tick could not run. True once the input has been missing long enough to ask its seat for it again. */
  blocked(nowMs: number, seats: readonly number[] = []): boolean {
    if (this.waitingSince === undefined) {
      this.waitingSince = nowMs;
      this.waitCount += 1;
    }
    this.recordHold(nowMs, seats);
    return nowMs - this.waitingSince >= ASK_AGAIN_AFTER_MS;
  }

  /** A tick is held because these seats are offline (never alters input-delivery stall accounting). */
  holding(nowMs: number, seats: readonly number[]): false {
    this.recordHold(nowMs, seats);
    return false;
  }

  /** Read-only view of whom the match is waiting for right now, or `null` when ticks can run. */
  snapshot(nowMs: number): NetWaiting | null {
    if (this.heldSince === undefined || this.heldSeats.length === 0) return null;
    return {
      seats: [...this.heldSeats],
      waitingMs: Math.max(0, nowMs - this.heldSince),
      sinceMs: this.heldSince,
    };
  }

  /** Clears the active wait and returns `true` for a step gate that may now advance. */
  clear(): true {
    this.stepped();
    return true;
  }

  stepped(): void {
    this.waitingSince = undefined;
    this.heldSince = undefined;
    this.heldSeats = [];
  }

  private recordHold(nowMs: number, seats: readonly number[]): void {
    if (this.heldSince === undefined) this.heldSince = nowMs;
    const unique = [...new Set(seats)];
    unique.sort((left, right) => left - right);
    this.heldSeats = unique;
  }
}

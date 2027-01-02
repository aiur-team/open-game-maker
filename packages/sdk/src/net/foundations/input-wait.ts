import type { NetSeat } from '@ogm/contracts';
import { formatWaitingLabel, WAIT_LABEL_AFTER_MS, WAIT_RING_AFTER_MS } from '@ogm/contracts/net-waiting';

export { formatWaitingLabel, WAIT_LABEL_AFTER_MS, WAIT_RING_AFTER_MS };

/**
 * How long this seat has waited for another seat's input (#3379). A tick runs only once every seat's input for it is
 * here; `input-timing.ts` keeps these waits rare.
 */
export const ASK_AGAIN_AFTER_MS = 500;

/** The other seats whose input a match waits for. A forfeited seat's last frame repeats, the same for everyone. */
export function playingPeers(seats: readonly NetSeat[], localSeat: number): number[] {
  return seats
    .filter((seat) => seat.seat !== localSeat && seat.userId !== '' && !seat.forfeited && !seat.spectator)
    .map((seat) => seat.seat);
}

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

  /** `changed` hears the waited-for seats each time they change, and `[]` when the wait ends. */
  constructor(private readonly changed: (seats: readonly number[]) => void = () => undefined) {}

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
    return this.isOverdue(nowMs);
  }

  /** The input has been missing for so long that its seat is asked for it again. */
  isOverdue(nowMs: number): boolean {
    return this.waitingSince !== undefined && nowMs - this.waitingSince >= ASK_AGAIN_AFTER_MS;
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

  /** A new match: its waits count from 0, and a wait still shown ends. */
  reset(): void {
    this.stepped();
    this.waitCount = 0;
  }

  stepped(): void {
    if (this.heldSeats.length > 0) this.changed([]);
    this.waitingSince = undefined;
    this.heldSince = undefined;
    this.heldSeats = [];
  }

  private recordHold(nowMs: number, seats: readonly number[]): void {
    if (this.heldSince === undefined) this.heldSince = nowMs;
    const unique = [...new Set(seats)];
    unique.sort((left, right) => left - right);
    const same = unique.length === this.heldSeats.length && unique.every((seat, at) => seat === this.heldSeats[at]);
    this.heldSeats = unique;
    if (!same) this.changed(unique);
  }
}

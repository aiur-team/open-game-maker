import { LIMITS, LIMITS_V2, type RoomClientMessage } from '@ogm/contracts';

/** Messages of each kind a client may send in a second. */
export const RATE_LIMITS = {
  input: 60,
  snapshot: LIMITS.snapshotPerSec,
  event: LIMITS.eventPerSec,
  'design.tx': LIMITS.designTxPerSec,
  presence: LIMITS.presencePerSec,
  phase: 10,
  'draft.load': 5,
  'draft.ready': 10,
  kick: 10,
  ping: 10,
  'net.inputs': LIMITS_V2.inputsPerSec,
  'net.state': LIMITS_V2.statePerSec,
  'net.event': LIMITS.eventPerSec,
  'net.checksum': LIMITS_V2.checksumPerSec,
  'net.timing': LIMITS_V2.timingPerSec,
  'net.recovery.request': LIMITS_V2.recoveryPerSec,
  'net.recovery': LIMITS_V2.recoveryPerSec,
  'net.ready': LIMITS_V2.readyPerSec,
  'net.start.request': LIMITS_V2.startRequestPerSec,
  'net.end.request': LIMITS_V2.endRequestPerSec,
  'net.signal': LIMITS_V2.signalPerSec,
  'net.seat.request': LIMITS_V2.seatRequestPerSec,
  'net.pause.ack': 2,
  'net.pause.late': 2,
  /** A page answers once per pause and once per player who joins during it, and several may come back at once. */
  'net.pause.position': 10,
  /** The menu, a look into another app and back again within a second are three. */
  'match.pause.request': 5,
  'match.resume.request': 2,
  'match.away.vote': 4,
} satisfies Record<RoomClientMessage['t'], number>;

/** Messages that the room refused, per connection and minute. */
export class Violations {
  private readonly windows = new Map<string, { count: number; startedAt: number }>();

  /** True once the connection has sent so many that it has to go. */
  add(sessionId: string): boolean {
    const now = Date.now();
    const previous = this.windows.get(sessionId);
    const isNew = previous === undefined || now - previous.startedAt >= 60_000;
    const window = isNew ? { count: 1, startedAt: now } : { ...previous, count: previous.count + 1 };
    this.windows.set(sessionId, window);
    return window.count >= 1_000;
  }

  delete(sessionId: string): void {
    this.windows.delete(sessionId);
  }
}

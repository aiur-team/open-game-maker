/**
 * Recovery bookkeeping, and the desync breaker (design §4.6, D-N2-7).
 *
 * A recovery loop is a game-bug amplifier: a wrong `digest()` turns into unbounded traffic the moment two seats
 * disagree, so the breaker lives here rather than in the four-client harness.
 */

export const RECOVERY_PER_SEC = 4;
export const RECOVERY_WINDOW_MS = 1_000;
/** A request nobody answered may be sent again after this long. */
export const REQUEST_RETRY_MS = 1_000;
/**
 * Requests for the same tick this close together were held up on the way, and one answer serves them all. Shorter than
 * most round trips: a seat may ask again as soon as it has the state but not the input.
 */
export const REPEAT_MS = 50;
export const MAX_RESYNCS = 3;
export const RESYNC_WINDOW_MS = 60_000;

export type RecoveryScope = 'shared' | 'seat' | 'events';

export interface RecoveryRequest {
  scope: RecoveryScope;
  tick: number;
  seat?: number;
}

/** A `net.recovery` answer as a seat receives it; `seat` names the owner of a `seat`-scope slice. */
export interface RecoveryAnswer extends RecoveryRequest {
  to?: number;
  snapshot?: string;
}

export class RecoveryBook {
  private readonly outstanding = new Map<string, { request: RecoveryRequest; sentAt: number }>();
  private readonly heard = new Map<string, { tick: number; atMs: number }>();
  private readonly sentAt: number[] = [];
  private readonly resyncsAt: number[] = [];
  private recoveryCount = 0;
  private hardResyncCount = 0;
  private desyncFlag = false;

  get recoveries(): number {
    return this.recoveryCount;
  }

  get hardResyncs(): number {
    return this.hardResyncCount;
  }

  get desynced(): boolean {
    return this.desyncFlag;
  }

  get pending(): readonly RecoveryRequest[] {
    return [...this.outstanding.values()].map(({ request }) => request);
  }

  /**
   * One request per scope and seat: the oldest outstanding request wins until it is overdue, and a full per-second
   * window drops the request entirely. `undefined` means nothing was sent.
   */
  request(scope: RecoveryScope, tick: number, nowMs: number, seat?: number): RecoveryRequest | undefined {
    const key = `${scope}:${seat ?? ''}`;
    const asked = this.outstanding.get(key);
    // A seat request is also how missing input is asked for, and the match stands still until it comes.
    if (scope !== 'seat' && this.tripped(nowMs)) return undefined;
    if (asked && nowMs - asked.sentAt < REQUEST_RETRY_MS) return undefined;
    if (!this.takeRateSlot(nowMs)) return undefined;
    const request: RecoveryRequest = seat === undefined ? { scope, tick } : { scope, tick, seat };
    this.outstanding.set(key, { request, sentAt: nowMs });
    this.recoveryCount += 1;
    return request;
  }

  /** Whether a seat asked for the same just before. After a stall its requests, one a second, arrive all at once. */
  repeats({ scope, tick, seat }: RecoveryRequest, from: number | undefined, nowMs: number): boolean {
    const key = `${from ?? ''}:${scope}:${seat ?? ''}`;
    const last = this.heard.get(key);
    if (last?.tick === tick && nowMs - last.atMs < REPEAT_MS) return true;
    this.heard.set(key, { tick, atMs: nowMs });
    return false;
  }

  /** A response arrived: the scope's slot frees immediately rather than waiting out the window. */
  settle(scope: RecoveryScope, seat?: number): void {
    this.outstanding.delete(`${scope}:${seat ?? ''}`);
  }

  /**
   * Records a restored recovery, `hard` when it missed the tick it was taken on. The fourth inside sixty seconds
   * trips the breaker: the seat reports itself desynced and asks for no state until the window has room again.
   */
  recordResync(nowMs: number, hard = true): void {
    if (hard) this.hardResyncCount += 1;
    this.resyncsAt.push(nowMs);
    this.tripped(nowMs);
  }

  /** Whether the breaker is open now. It closes by itself: a seat left wrong for good decides its own winner. */
  tripped(nowMs: number): boolean {
    while (this.resyncsAt.length > 0 && this.resyncsAt[0]! < nowMs - RESYNC_WINDOW_MS) this.resyncsAt.shift();
    this.desyncFlag = this.resyncsAt.length > MAX_RESYNCS;
    return this.desyncFlag;
  }

  /** A new epoch starts clean: recovery state never spans a match. */
  reset(): void {
    this.outstanding.clear();
    this.heard.clear();
    this.sentAt.length = 0;
    this.resyncsAt.length = 0;
    this.recoveryCount = 0;
    this.hardResyncCount = 0;
    this.desyncFlag = false;
  }

  private takeRateSlot(nowMs: number): boolean {
    while (this.sentAt.length > 0 && this.sentAt[0]! <= nowMs - RECOVERY_WINDOW_MS) this.sentAt.shift();
    if (this.sentAt.length >= RECOVERY_PER_SEC) return false;
    this.sentAt.push(nowMs);
    return true;
  }
}

import type { NetTimingPayload } from '@ogm/contracts';

import { STEP_MS } from '../../core/clock.js';
import { PieceGap } from './piece-gap.js';

/**
 * How far ahead each seat stamps its own input, and how fast it runs (#3379).
 *
 * Only the seat that applies an input knows whether it came in time, so every seat tells the others the delay their
 * input really needed, and each uses the most its peers asked for. A seat that waited is also left behind the others,
 * and its input would then need longer for good, so it runs a little faster until it is level again. Both only move
 * the waits; agreement never depends on them.
 */
export const MAX_ADAPTIVE_DELAY_TICKS = 30;
/** The worst of the last few seconds counts, so one burst of jitter does not cause a wait each time it comes back. */
const WINDOW_SECONDS = 4;
const SEND_EVERY_MS = 250;
const RAISE_EVERY_MS = 100;
const LEVEL_TICKS = 2;
const CATCH_UP_PACE = 1.1;
const ROOM_PAUSED_MS = 1_000;

interface Peer {
  delay: number;
  lag: number | undefined;
  /** The delay this peer asked of the local seat. */
  asks: number;
  /** The newest input seen since this peer first told its delay; 0 until then, which says nothing about its link. */
  newest: number;
  /** The most its input needed here, per second. */
  needs: Map<number, number>;
}

export class InputTiming {
  private delay: number;
  private readonly peers = new Map<number, Peer>();
  private tickZeroMs: number | undefined;
  private lag: number | undefined;
  private sentMs = -Infinity;
  /** A new match names its gaps again. */
  private readonly gap = new PieceGap();

  constructor(private readonly minimum: number) {
    this.delay = minimum;
  }

  get delayTicks(): number {
    return this.delay;
  }

  /** The room's clock. The least delayed report is the closest one, until a pause moves the clock itself. */
  roomTick(tick: number, nowMs: number): void {
    const zero = nowMs - tick * STEP_MS;
    if (this.tickZeroMs === undefined || zero < this.tickZeroMs || zero > this.tickZeroMs + ROOM_PAUSED_MS) {
      this.tickZeroMs = zero;
    }
  }

  /** The seats this match still waits for; one that left asks for nothing. */
  keep(seats: readonly number[]): void {
    for (const seat of [...this.peers.keys()]) if (!seats.includes(seat)) this.peers.delete(seat);
  }

  told(seat: number, message: NetTimingPayload, localSeat: number): void {
    const asks = message.needs.find((need) => need.seat === localSeat)?.ticks ?? 0;
    const peer = this.peers.get(seat) ?? { newest: 0, needs: new Map<number, number>() };
    this.peers.set(seat, { ...peer, delay: message.delay, lag: message.lag, asks });
  }

  /** A seat's input up to `newest` arrived. `nextTick` has been waiting for it since `sinceMs`, if at all. */
  arrived(seat: number, newest: number, nowMs: number, nextTick: number, sinceMs: number | undefined): void {
    const peer = this.peers.get(seat);
    if (!peer) return;
    // Everyone waits one trip for tick 1, however early the input is sent after it.
    const late = sinceMs !== undefined && nextTick > 1 && peer.newest < nextTick && newest >= nextTick;
    peer.newest = Math.max(peer.newest, newest);
    if (late) this.need(peer, peer.delay + Math.ceil((nowMs - sinceMs) / STEP_MS), nowMs);
  }

  /** Before `tick` runs. Returns the timing to send the other seats, when it is time to. */
  step(tick: number, nowMs: number, canShorten: () => boolean): Omit<NetTimingPayload, 'epoch' | 'seat'> | undefined {
    for (const peer of this.peers.values()) {
      if (peer.newest > 0) this.need(peer, peer.delay - (peer.newest - tick), nowMs);
    }
    if (this.tickZeroMs !== undefined) this.lag = Math.max(0, Math.round((nowMs - this.tickZeroMs) / STEP_MS) - tick);
    const asked = Math.max(this.minimum, ...[...this.peers.values()].map(({ asks }) => asks));
    const target = Math.min(MAX_ADAPTIVE_DELAY_TICKS, asked);
    const sinceSent = nowMs - this.sentMs;
    if (sinceSent < (target > this.delay ? RAISE_EVERY_MS : SEND_EVERY_MS)) return undefined;
    // One tick at a time, and never without telling: the others work out what this seat needs from its delay.
    if (target > this.delay) this.delay = target;
    else if (target < this.delay && this.gap.free(nowMs, this.behindTicks) && canShorten()) this.delay -= 1;
    this.sentMs = nowMs;
    const oldest = Math.floor(nowMs / 1_000) - WINDOW_SECONDS;
    const needs = [...this.peers].map(([seat, peer]) => {
      for (const second of peer.needs.keys()) if (second <= oldest) peer.needs.delete(second);
      return { seat, ticks: Math.max(0, ...peer.needs.values()) };
    });
    return { delay: this.delay, ...(this.lag === undefined ? {} : { lag: this.lag }), needs };
  }

  /** How fast to run: a little faster while another seat is clearly ahead of this one. */
  get pace(): number {
    return this.behindTicks > LEVEL_TICKS ? CATCH_UP_PACE : 1;
  }

  /** The game: nothing the local player steers is moving, as between two pieces (#3881). */
  between(on: boolean, nowMs: number): void {
    this.gap.set(on, nowMs);
  }

  /** `pace`, unless catching up waits for a gap. */
  gated(pace: number, nowMs: number): number {
    return pace > 1 && !this.gap.free(nowMs, this.behindTicks) ? 1 : pace;
  }

  /**
   * Whether this seat, which has reached `tick`, holds the next one with every input here: a gap stretched for a seat
   * clearly behind holds the match like a wait, without telling anyone, since nobody is missing.
   */
  holds(tick: number, nowMs: number): boolean {
    return this.gap.holds(nowMs, this.aheadTicks(tick, nowMs));
  }

  /** How many ticks this seat is behind the seat furthest ahead. */
  get behindTicks(): number {
    const lags = this.lags();
    return this.lag === undefined || lags.length === 0 ? 0 : Math.max(0, this.lag - Math.min(...lags));
  }

  /** How many ticks the slowest other seat is behind this one, which has reached `tick` at `nowMs`. */
  aheadTicks(tick: number, nowMs: number): number {
    const lags = this.lags();
    if (this.tickZeroMs === undefined || lags.length === 0) return 0;
    return Math.max(0, Math.max(...lags) - (Math.round((nowMs - this.tickZeroMs) / STEP_MS) - tick));
  }

  private lags(): number[] {
    return [...this.peers.values()].flatMap(({ lag }) => lag ?? []);
  }

  /** An interruption is no reason for a longer delay, so a wait past the longest one does not count. */
  private need(peer: Peer, ticks: number, nowMs: number): void {
    if (ticks > peer.delay + MAX_ADAPTIVE_DELAY_TICKS) return;
    const second = Math.floor(nowMs / 1_000);
    peer.needs.set(second, Math.max(peer.needs.get(second) ?? 0, Math.min(MAX_ADAPTIVE_DELAY_TICKS, ticks)));
  }
}

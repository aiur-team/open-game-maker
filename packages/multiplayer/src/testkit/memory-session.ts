import type { Message, SendOptions, SendResult } from '../channels.js';
import type { MultiplayerManifest } from '../manifest.js';
import type { Seat, SeatInfo } from '../seats.js';
import type { CloseReason, EndReason, Match, RoomClock, Session, SessionEvents } from '../session.js';
import { allChannels, SendLimits } from './channels.js';
import type { LinkQuality, VirtualClock } from './network.js';

/** From when the match's steps are counted, and where a pause holds them. */
export interface Timing {
  readonly startAt: number;
  readonly pausedAt?: number;
  /** The step of the last pause, below which the count never falls. */
  readonly floor: number;
}

export function stepAt(timing: Timing, nowMs: number, stepsPerSecond: number): number {
  const elapsed = Math.min(nowMs, timing.pausedAt ?? nowMs) - timing.startAt;
  /* The small addition: a time that was made from a step has to give that step again. */
  return Math.max(timing.floor, Math.floor((elapsed * stepsPerSecond) / 1_000 + 1e-6));
}

export type RoomEvent =
  /** Back again. `matchId` is the match that runs now, `lastEnd` how the last one ended. */
  | { t: 'connected'; matchId: string | undefined; lastEnd: EndReason }
  | { t: 'seats'; seats: readonly SeatInfo[] }
  | { t: 'leader'; seat: Seat }
  | { t: 'start'; match: Match; leader: Seat; timing: Timing; waitForCopy: boolean }
  | { t: 'copy-wanted'; ticket: number }
  | { t: 'copy'; data: Uint8Array | null }
  | { t: 'message'; matchId: string; message: Message; newest?: { key: number; order: number } }
  | { t: 'pause'; step: number; by: Seat | null; timing: Timing }
  | { t: 'resume'; step: number; at: number; timing: Timing }
  | { t: 'end'; matchId: string; why: EndReason }
  | { t: 'closed'; why: CloseReason };

export type RoomRequest =
  | { t: 'ready'; ready: boolean }
  | { t: 'start' | 'pause' | 'resume' | 'end' | 'leave' | 'copy' }
  | { t: 'give-copy'; ticket: number; data: Uint8Array }
  | {
      t: 'message';
      matchId: string;
      channel: string;
      data: Uint8Array;
      to: NonNullable<SendOptions['to']>;
      newest?: { key: number; order: number };
    };

export interface SessionOptions {
  readonly mySeat: Seat | null;
  readonly manifest: MultiplayerManifest;
  readonly clock: VirtualClock;
  readonly link: LinkQuality;
  /** Hands a request to the current connection. */
  request(request: RoomRequest): void;
}

/** One device's end of the room in memory. It knows only what has reached it. */
export class MemorySession implements Session {
  readonly mySeat: Seat | null;
  seats: readonly SeatInfo[] = [];
  leader: Seat | null = null;
  match: Match | null = null;
  paused = false;
  private connected = true;
  /** Back in a running match, but not told yet where it stands. */
  private returning = false;
  private isClosed = false;
  private timing: Timing = { startAt: 0, floor: 0 };
  private order = 0;
  private readonly newest = new Map<string, number>();
  private readonly channels;
  private readonly limits: SendLimits;
  private readonly listeners: { [Name in keyof SessionEvents]?: Set<(event: SessionEvents[Name]) => void> } = {};

  constructor(private readonly options: SessionOptions) {
    this.mySeat = options.mySeat;
    this.channels = allChannels(options.manifest);
    this.limits = new SendLimits(this.channels, 1);
  }

  clock(): RoomClock {
    const roomMs = this.options.clock.nowMs;
    const step = this.match ? stepAt(this.timing, roomMs, this.options.manifest.play.stepsPerSecond) : 0;
    return { roomMs, step, roundTripMs: 2 * this.options.link.delayMs };
  }

  setReady(ready: boolean): void {
    this.request({ t: 'ready', ready });
  }
  requestStart(): void {
    this.request({ t: 'start' });
  }
  requestPause(): void {
    this.request({ t: 'pause' });
  }
  requestResume(): void {
    this.request({ t: 'resume' });
  }
  requestEnd(): void {
    this.request({ t: 'end' });
  }
  requestCopy(): void {
    this.request({ t: 'copy' });
  }
  giveCopy(ticket: number, data: Uint8Array): void {
    this.request({ t: 'give-copy', ticket, data: data.slice() });
  }
  leave(): void {
    if (this.isClosed) return;
    this.request({ t: 'leave' });
    this.close('left');
  }

  send(channel: string, data: Uint8Array, { to = 'others', key = 0 }: SendOptions = {}): SendResult {
    if (!this.connected || this.returning || this.isClosed) return { ok: false, why: 'not-connected' };
    if (!this.match) return { ok: false, why: 'no-match' };
    if (this.mySeat === null) return { ok: false, why: 'no-seat' };
    const why = this.limits.refusal(channel, data.length, this.options.clock.nowMs);
    if (why) return { ok: false, why };
    this.sendUnchecked(channel, data, to, key);
    return { ok: true };
  }

  /** What a changed client could do. Only for the check that the room looks for itself. */
  sendUnchecked(channel: string, data: Uint8Array, to: NonNullable<SendOptions['to']> = 'others', key = 0): void {
    const newest =
      this.channels.get(channel)?.delivery === 'newest-wins' ? { key, order: (this.order += 1) } : undefined;
    this.request({ t: 'message', matchId: this.match?.id ?? '', channel, data: data.slice(), to, newest });
  }

  on<Name extends keyof SessionEvents>(name: Name, listener: (event: SessionEvents[Name]) => void): () => void {
    const listeners = (this.listeners[name] ??= new Set() as never) as Set<(event: SessionEvents[Name]) => void>;
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }

  /** The connection broke. */
  lost(): void {
    if (!this.connected || this.isClosed) return;
    this.connected = false;
    this.emit('connection', { connected: false });
  }

  receive(event: RoomEvent): void {
    if (this.isClosed) return;
    switch (event.t) {
      case 'connected':
        this.connected = true;
        this.returning = event.matchId !== undefined;
        this.emit('connection', { connected: true });
        if (this.match && this.match.id !== event.matchId) this.end(event.lastEnd);
        return;
      case 'seats':
        this.seats = event.seats;
        return this.emit('seats', event.seats);
      case 'leader':
        return this.follow(event.seat);
      case 'start':
        return this.start(event);
      case 'copy-wanted':
        return this.emit('copy-wanted', { ticket: event.ticket });
      case 'copy':
        return this.emit('copy', { data: event.data });
      case 'message':
        return this.receiveMessage(event);
      case 'pause':
        this.timing = event.timing;
        this.paused = true;
        return this.emit('pause', { step: event.step, by: event.by });
      case 'resume':
        this.timing = event.timing;
        this.paused = false;
        return this.emit('resume', { step: event.step, at: event.at });
      case 'end':
        return event.matchId === this.match?.id ? this.end(event.why) : undefined;
      case 'closed':
        return this.close(event.why);
    }
  }

  private start(event: Extract<RoomEvent, { t: 'start' }>): void {
    if (this.match?.id !== event.match.id) {
      this.leader = null;
      this.newest.clear();
    }
    this.returning = false;
    this.match = event.match;
    this.timing = event.timing;
    this.paused = event.timing.pausedAt !== undefined;
    this.follow(event.leader);
    this.emit('start', { match: event.match, waitForCopy: event.waitForCopy });
  }

  private end(why: EndReason): void {
    const matchId = this.match!.id;
    this.match = null;
    this.leader = null;
    this.paused = false;
    this.emit('end', { matchId, why });
  }

  private follow(seat: Seat): void {
    const previous = this.leader;
    if (previous === seat) return;
    this.leader = seat;
    this.emit('leader', { seat, previous });
  }

  private receiveMessage({ matchId, message, newest }: Extract<RoomEvent, { t: 'message' }>): void {
    if (matchId !== this.match?.id) return;
    if (newest) {
      const value = `${message.from} ${message.channel} ${newest.key}`;
      if (newest.order <= (this.newest.get(value) ?? 0)) return;
      this.newest.set(value, newest.order);
    }
    this.emit('message', message);
  }

  private close(why: CloseReason): void {
    this.isClosed = true;
    this.match = null;
    this.emit('closed', { why });
  }

  private request(request: RoomRequest): void {
    if (this.connected && !this.isClosed) this.options.request(request);
  }

  private emit<Name extends keyof SessionEvents>(name: Name, event: SessionEvents[Name]): void {
    for (const listener of [...(this.listeners[name] ?? [])]) listener(event);
  }
}

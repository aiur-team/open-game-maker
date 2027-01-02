import type { Message, Recipient, SendOptions, SendResult } from '../channels.js';
import type { MultiplayerManifest } from '../manifest.js';
import type { Seat, SeatInfo } from '../seats.js';
import type { CloseReason, EndReason, Match, RoomClock, Session, SessionEvents } from '../session.js';
import { allChannels, SendLimits } from './channels.js';
import type { LinkQuality, VirtualClock } from './network.js';

/** How often held messages are tried again. */
const HELD_RETRY_MS = 5;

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
  | { t: 'opened'; matchId: string }
  | { t: 'newcomers'; matchId: string; refuse: boolean }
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
  /** What reached a sleeping device. It hears of it when it wakes. */
  private asleep: RoomEvent[] | undefined;
  private link: LinkQuality;
  /** Back in a running match, but not told yet where it stands. */
  private returning = false;
  private isClosed = false;
  private timing: Timing = { startAt: 0, floor: 0 };
  private order = 0;
  private readonly newest = new Map<string, number>();
  private readonly channels;
  private readonly limits: SendLimits;
  /** Reliable messages over the rate, for each channel, and whether the end of the match waits behind them. */
  private readonly held = new Map<string, { data: Uint8Array; to: Recipient }[]>();
  private endsAfterHeld = false;
  private readonly listeners: { [Name in keyof SessionEvents]?: Set<(event: SessionEvents[Name]) => void> } = {};

  constructor(private readonly options: SessionOptions) {
    this.mySeat = options.mySeat;
    this.link = options.link;
    this.channels = allChannels(options.manifest);
    this.limits = new SendLimits(this.channels, options.manifest.seats.max, 1);
  }

  clock(): RoomClock {
    const roomMs = this.options.clock.nowMs;
    const step = this.match ? stepAt(this.timing, roomMs, this.options.manifest.play.stepsPerSecond) : 0;
    return { roomMs, step, roundTripMs: 2 * this.link.delayMs };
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
    if (this.held.size > 0) this.endsAfterHeld = true;
    else this.request({ t: 'end' });
  }
  gameOpened(): void {
    if (this.match && !this.returning) this.request({ t: 'opened', matchId: this.match.id });
  }
  refuseNewcomers(refuse: boolean): void {
    if (this.match && !this.returning) this.request({ t: 'newcomers', matchId: this.match.id, refuse });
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
    const why = this.limits.problem(channel, data.length);
    if (why) return { ok: false, why };
    if (!this.held.has(channel) && this.take(channel, to)) this.sendUnchecked(channel, data, to, key);
    else if (!this.hold(channel, data, to)) return { ok: false, why: 'too-fast' };
    return { ok: true };
  }

  private take(channel: string, to: Recipient): boolean {
    return this.limits.take(channel, to === 'leader' ? this.leader! : to, this.options.clock.nowMs);
  }

  /** Nothing overtakes a held message on its channel. */
  private hold(channel: string, data: Uint8Array, to: Recipient): boolean {
    const { delivery, perSecond } = this.channels.get(channel)!;
    const waiting = this.held.get(channel) ?? [];
    if (delivery === 'newest-wins' || waiting.length >= perSecond) return false;
    if (this.held.size === 0) this.options.clock.after(HELD_RETRY_MS, () => this.sendHeld());
    waiting.push({ data: data.slice(), to });
    this.held.set(channel, waiting);
    return true;
  }

  private sendHeld(): void {
    if (this.held.size === 0) return;
    if (this.asleep) return void this.options.clock.after(HELD_RETRY_MS, () => this.sendHeld());
    for (const [channel, waiting] of [...this.held]) {
      while (waiting.length > 0 && this.take(channel, waiting[0]!.to)) {
        const { data, to } = waiting.shift()!;
        this.sendUnchecked(channel, data, to);
      }
      if (waiting.length === 0) this.held.delete(channel);
    }
    if (this.held.size > 0) this.options.clock.after(HELD_RETRY_MS, () => this.sendHeld());
    else if (this.endsAfterHeld) this.request({ t: 'end' });
    if (this.held.size === 0) this.endsAfterHeld = false;
  }

  private dropHeld(): void {
    this.held.clear();
    this.endsAfterHeld = false;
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
    this.dropHeld();
    this.emit('connection', { connected: false });
  }

  get sleeps(): boolean {
    return this.asleep !== undefined;
  }

  sleep(): void {
    this.asleep ??= [];
  }

  wake(): void {
    const events = this.asleep ?? [];
    this.asleep = undefined;
    for (const event of events) this.receive(event);
  }

  useLink(link: LinkQuality): void {
    this.link = link;
  }

  receive(event: RoomEvent): void {
    if (this.isClosed) return;
    if (this.asleep) return void this.asleep.push(event);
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
    this.dropHeld();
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
    this.dropHeld();
    this.emit('closed', { why });
  }

  private request(request: RoomRequest): void {
    if (this.connected && !this.isClosed) this.options.request(request);
  }

  private emit<Name extends keyof SessionEvents>(name: Name, event: SessionEvents[Name]): void {
    for (const listener of [...(this.listeners[name] ?? [])]) listener(event);
  }
}

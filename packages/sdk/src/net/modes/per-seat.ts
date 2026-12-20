import type { ActionFrame, InputFrame, NetSeat, NetStart, NetTimingPayload, Snapshot } from '@ogm/contracts';

import type { Rng } from '../../core/rng.js';
import { decodeBase64, encodeBase64, packJson, unpackJson } from '../codec.js';
import { decodeInputFrame, encodeInputFrame } from '../input-codec.js';
import { ClockSync, StartGate, type ClockSample } from '../foundations/clock-sync.js';
import { ChecksumLedger, fold } from '../foundations/checksum.js';
import { type RecoveryAnswer, RecoveryBook, type RecoveryScope } from '../foundations/recovery.js';
import { Reconstructions } from '../foundations/reconstructions.js';
import { InputTiming, MAX_ADAPTIVE_DELAY_TICKS } from '../foundations/input-timing.js';
import { InputWait } from '../foundations/input-wait.js';
import { type MatchSnapshot, Resync, type StateCopy } from '../foundations/resync.js';
import { createStreams, type Streams } from '../foundations/streams.js';
import { encodeSeatState, payloadFor, SEAT_STATE_BUDGET, type VisibilityOptions } from '../visibility.js';
import { DEFAULT_INPUT_DELAY_TICKS, InputRings, type StampedFrame } from '../foundations/tick-inputs.js';

import { clampDelay, repeats, seatRecord, stamped, type PerSeatModeOptions } from './per-seat-support.js';

export type { PerSeatDiagnostics, PerSeatModeOptions } from './per-seat-support.js';

/**
 * Per-seat authority (design §3.2). Every seat runs the whole simulation at the fixed step and applies every input,
 * its own included, at least `inputDelayTicks` after it was sampled. A tick runs only once every seat's input for it has
 * arrived, and none is ever skipped, so every client plays the same match however slow its link or machine is (#3379).
 * Agreement is proven by a shared checksum; a disagreement is settled by a snapshot restored on the tick it was taken.
 *
 * Nothing here reads ambient time or randomness: `options.now()` is the only clock and every draw comes from the
 * seeded streams, because `src/test/no-random.test.ts` scans this directory.
 */

/* Literals rather than a value import from `@ogm/contracts`: the package root re-exports every contract family, so
 * importing one number from it pulls the whole index — including modules that read `node:fs` — into a template's
 * browser bundle and breaks its production build. `codec.test.ts` asserts these stay equal to the contract's. */
export { SEAT_STATE_BUDGET };
export const RECOVERY_BUDGET = 65_536;
export const DEFAULT_SEAT_STATE_HZ = 10;
export const CHECKSUM_EVERY_TICKS = 30;
/** `LIMITS_V2.inputFramesPerMessage`. */
const FRAMES_PER_MESSAGE = 8;

export class PerSeatMode {
  localSeat: number;
  private readonly rings: InputRings;
  private readonly clock = new ClockSync();
  private readonly gate: StartGate;
  private readonly recovery = new RecoveryBook();
  private readonly sums = new ChecksumLedger();
  private readonly lastAccepted = new Map<number, number>();
  private readonly resync = new Resync();
  private owed: { message: { scope: RecoveryScope; tick: number; seat?: number }; from?: number }[] = [];
  private wait = new InputWait();
  private timing: InputTiming;
  private lastOwnTick = 0;
  /** This client reloaded: the others hold input of its seat that it no longer has, so it must take their match over. */
  private lost = false;
  private resyncedAt = 0;
  private readonly pendingStates = new Map<number, { tick: number; state: unknown }[]>();
  private readonly reconstructions = new Reconstructions((seat) => this.options.hooks.capture?.({ seat })?.state);
  private seats: NetSeat[];
  private hasSeatTable = false;
  private epochPrimary: number | undefined;
  private epoch = '';
  private currentTick = 0;
  private inputSequence = 0;
  private stateSequence = 0;
  private lastRemoteUpdateMs = 0;
  private streams: Streams | undefined;
  private stateEveryTicks: number;
  private inputDelayTicks: number;
  private started = false;
  private warnings = 0;
  private readonly warned = new Set<string>();
  private disposed = false;

  constructor(private readonly options: PerSeatModeOptions) {
    this.localSeat = options.localSeat;
    this.seats = [seatRecord(options.localSeat)];
    this.inputDelayTicks = clampDelay(options.manifest.net?.inputDelayTicks ?? DEFAULT_INPUT_DELAY_TICKS);
    this.stateEveryTicks = Math.max(1, Math.round(60 / (options.manifest.net?.seatStateHz ?? DEFAULT_SEAT_STATE_HZ)));
    this.timing = new InputTiming(this.inputDelayTicks);
    this.rings = new InputRings({ seats: [options.localSeat] });
    this.gate = new StartGate({
      resetClock: (tick) => options.resetClock(tick),
      pauseClock: () => options.pauseClock(),
      resumeClock: () => options.resumeClock(),
    });
    options.diagnostics.inputDelayTicks = this.inputDelayTicks;
    this.syncDiagnostics();
  }

  get mode(): 'per-seat' {
    return 'per-seat';
  }

  setLocalSeat(seat: number): void {
    if (this.started && seat !== this.localSeat) throw new Error('local seat cannot change during an epoch');
    this.localSeat = seat;
  }

  get tick(): number {
    return this.currentTick;
  }

  get currentEpoch(): string {
    return this.epoch;
  }

  get isStarted(): boolean {
    return this.started;
  }

  rng(stream: 'shared' | 'private' | number): Rng {
    if (!this.streams) throw new Error('gm.net streams are unavailable before net.start');
    if (stream === 'shared') return this.streams.shared();
    if (stream === 'private') return this.streams.private();
    return this.streams.seat(stream);
  }

  /** True when this client holds no seat: it receives state but never publishes or answers a recovery. */
  get spectator(): boolean {
    return this.seats.find((seat) => seat.seat === this.localSeat)?.spectator === true;
  }

  get seatList(): readonly NetSeat[] {
    return this.seats;
  }

  /** The room elects the lowest connected, occupied, non-forfeited seat before an epoch. */
  get currentPrimarySeat(): number | null {
    if (this.epochPrimary !== undefined) return this.epochPrimary;
    if (!this.hasSeatTable) return null;
    return this.seats.reduce<number | null>((primary, seat) => {
      if (!seat.userId || !seat.connected || seat.forfeited || seat.spectator) return primary;
      return primary === null ? seat.seat : Math.min(primary, seat.seat);
    }, null);
  }

  digest(): readonly number[] {
    return this.options.hooks.digest?.() ?? [];
  }

  /** The start gate, called from `RuntimeImpl.advance` before the clock moves (D-N2-12). */
  gateOpen(nowMs?: number): boolean {
    return this.gate.evaluate(this.clock.serverMs(nowMs ?? this.options.now()));
  }

  /** The tick-stamped frame this client holds for `seat`, decoded for the game. */
  frameFor(seat: number, tick: number): ActionFrame | undefined {
    const frame = this.rings.frameFor(seat, tick);
    return frame ? decodeInputFrame(stamped(frame), this.options.manifest.inputs.actions) : undefined;
  }

  /**
   * The local seat's input for `frame.tick`, sampled and put on the wire straight away.
   *
   * A client samples at real time and simulates `inputDelayTicks` later, which is what lets every other seat
   * reconstruct the tick before it is stepped; sending during the step would always be one latency late.
   */
  sampleLocal(frame: ActionFrame): void {
    if (this.disposed || !this.started || frame.playerIndex !== this.localSeat) return;
    if (this.rings.frameFor(this.localSeat, frame.tick)) return;
    const encoded = encodeInputFrame(frame, this.options.manifest.inputs.actions, ++this.inputSequence);
    this.rings.record({ ...encoded, seat: this.localSeat });
    this.lastOwnTick = Math.max(this.lastOwnTick, frame.tick);
    if ((frame.tick - this.inputDelayTicks) % this.rings.cadenceTicks === 0) this.sendInputs(frame.tick);
  }

  /**
   * Whether `tick` may run: every other seat's input for it is here and no state copy is pending. Guessing a missing
   * input instead loses the presses in it for good, because nothing replays them, and each client then plays on alone.
   */
  canStep(tick: number): boolean {
    if (this.disposed || !this.started || this.spectator) return true;
    const nowMs = this.options.now();
    const unanswered = this.resync.holding(tick, nowMs);
    for (const { scope, seat } of unanswered) this.requestRecovery(scope, tick - 1, seat);
    if (unanswered.length > 0) return false;
    const peers = this.peers();
    // Its input may still reach a few ticks on, but a game pauses itself while a seat is away and would waste them.
    if (this.seats.some(({ seat, connected }) => !connected && peers.includes(seat))) return false;
    const missing = peers.filter((seat) => !this.rings.frameFor(seat, tick));
    if (peers.length === 0 || (missing.length === 0 && !this.lost)) return true;
    const overdue = this.wait.blocked(nowMs);
    if (this.lost) this.requestRecovery('seat', 0, peers[0]);
    else if (overdue) for (const seat of missing) this.requestRecovery('seat', tick, seat);
    this.syncDiagnostics();
    return false;
  }

  /** The other seats whose input this match waits for. A forfeited seat's last frame repeats, the same for everyone. */
  private peers(): number[] {
    return this.seats
      .filter((seat) => seat.seat !== this.localSeat && seat.userId !== '' && !seat.forfeited && !seat.spectator)
      .map((seat) => seat.seat);
  }

  /** Frames per seat for this step: the local seat's own frame plus one per other seat. */
  beforeStep(tick: number, frames: ActionFrame[]): void {
    if (this.disposed) return;
    this.currentTick = tick;
    this.gateOpen();
    if (!this.started) return;

    // The frame is sent stamped the current delay ahead. Without one, what is held repeats: no tick is left unsent.
    const local = frames.find((frame) => frame.playerIndex === this.localSeat);
    this.wait.stepped();
    const timing = this.timing.step(tick, this.options.now(), () =>
      repeats(this.rings.frameFor(this.localSeat, this.lastOwnTick), local, this.options.manifest.inputs.actions),
    );
    for (let due = this.lastOwnTick + 1; due <= tick + this.timing.delayTicks; due += 1) {
      if (local) this.sampleLocal({ ...local, tick: due });
      else this.repeatLocal(due);
    }
    // After the input, so that a longer delay is announced once input stamped that far ahead is on its way.
    if (timing && !this.spectator) {
      this.options.send('net.timing', { epoch: this.epoch, seat: this.localSeat, ...timing });
    }
    if (local) frames.splice(0, frames.length, ...frames.filter((frame) => frame.playerIndex !== this.localSeat));
    const own = this.rings.frameFor(this.localSeat, tick) ?? this.rings.lastAtOrBefore(this.localSeat, tick);
    if (own) frames.push(decodeInputFrame(stamped(own), this.options.manifest.inputs.actions));

    for (const seat of this.seats) {
      if (seat.seat === this.localSeat) continue;
      const collected = this.rings.collect(seat.seat, tick);
      if (!collected.frame) continue;
      frames.push(decodeInputFrame(stamped(collected.frame), this.options.manifest.inputs.actions));
    }

    this.syncDiagnostics();
  }

  private repeatLocal(tick: number): void {
    const last = this.rings.lastAtOrBefore(this.localSeat, tick);
    const actions = last ? decodeInputFrame(stamped(last), this.options.manifest.inputs.actions).actions : {};
    this.sampleLocal({ playerIndex: this.localSeat, tick, source: 'network', actions });
  }

  afterStep(tick: number): void {
    if (this.disposed || !this.started) return;
    this.currentTick = tick;
    for (const seat of this.seats) this.rings.markSimulated(seat.seat, tick);
    if (tick % this.stateEveryTicks === 0) this.reconstructions.record(tick, this.seats);
    // A slice published at tick T is the owner's state *after* T, so it is applied after this seat's own step of T:
    // applying it any earlier would leave the receiver one move ahead of the owner, or one behind.
    this.applyPublishedStates(tick);
    for (const copy of this.resync.due(tick)) this.restoreCopy(copy);
    if (tick % this.stateEveryTicks === 0) this.publishState(tick);
    if (tick % CHECKSUM_EVERY_TICKS === 0) this.publishChecksum(tick);
    const owed = this.owed;
    this.owed = [];
    for (const { message, from } of owed) this.answerRecovery(message, from);
    this.syncDiagnostics();
  }

  handleMessage(type: string, payload: unknown, from?: number): void {
    if (this.disposed) return;
    if (type === 'net.clock') {
      this.sampleClock(payload as ClockSample);
      return;
    }
    if (type === 'net.start') {
      this.start(payload as NetStart);
      return;
    }
    if (type === 'net.start.cancel' || type === 'net.epoch.end') {
      this.gate.cancel();
      this.started = false;
      this.epochPrimary = undefined;
      this.options.emitSeats(this.seats);
      this.syncDiagnostics();
      return;
    }
    if (type === 'net.seats') {
      this.setSeats((payload as { seats: NetSeat[] }).seats);
      return;
    }
    if (type === 'net.primary') {
      const primary = payload as { epoch: string; seat: number };
      if (this.started && primary.epoch === this.epoch && this.epochPrimary !== primary.seat) {
        this.epochPrimary = primary.seat;
        this.options.emitSeats(this.seats);
      }
      return;
    }
    if (!this.started) return;

    if (type === 'net.tick') {
      // Only tells who is behind. Moving the clock to it would skip ticks.
      this.timing.roomTick((payload as { tick: number }).tick, this.options.now());
      return;
    }
    if (type === 'net.timing') {
      const told = payload as NetTimingPayload;
      return void (told.epoch === this.epoch && this.timing.told(told.seat, told, this.localSeat));
    }
    if (type === 'net.inputs') {
      this.receiveInputs(payload as { epoch: string; seat: number; firstTick: number; frames: InputFrame[] });
      return;
    }
    if (type === 'net.state') {
      this.receiveState(payload as { epoch: string; seat: number; seq: number; tick: number; data: string });
      return;
    }
    if (type === 'net.checksum') {
      this.receiveChecksum(payload as { epoch: string; scope: 'shared' | 'seat'; tick: number; sum: number });
      return;
    }
    if (type === 'net.recovery.request') {
      this.answerRecovery(payload as { scope: RecoveryScope; tick: number; seat?: number }, from);
      return;
    }
    if (type === 'net.recovery') {
      this.applyRecovery(payload as RecoveryAnswer);
    }
  }

  /** How fast to run: above 1 while this seat is behind the others. */
  get pace(): number {
    return this.started && !this.spectator ? this.timing.pace : 1;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rings.dispose();
    this.resync.clear();
    this.pendingStates.clear();
    this.sums.clear();
    this.warned.clear();
  }

  private start(start: NetStart): void {
    if (this.started && this.epoch === start.epoch) {
      this.epochPrimary = start.primarySeat;
      this.setSeats(start.seats);
      return;
    }
    this.epoch = start.epoch;
    this.epochPrimary = start.primarySeat;
    this.hasSeatTable = true;
    this.seats = [...start.seats];
    this.streams = createStreams(start.seed, start.privateSeed ?? 0);
    this.rings.setSeats(this.seats.map((seat) => seat.seat));
    this.recovery.reset();
    this.sums.clear();
    this.lastAccepted.clear();
    this.resync.clear();
    this.owed = [];
    this.wait = new InputWait();
    this.timing = new InputTiming(this.inputDelayTicks);
    this.currentTick = 0;
    this.lastOwnTick = 0;
    this.lost = false;
    this.resyncedAt = 0;
    this.pendingStates.clear();
    this.reconstructions.clear();
    this.options.emitSeats(this.seats);
    this.options.emitStart(start);

    const local = start.seats.find((seat) => seat.seat === this.localSeat);
    if (local === undefined) throw new Error(`net.start has no room for seat ${this.localSeat}`);

    this.started = true;
    this.gate.arm(start.startAt);
    // A late client still starts at tick 0: the others wait for its input, or answer with the match they have reached.
    this.options.diagnostics.lateStartTicks = this.clock.tickAt(this.clock.serverMs(this.options.now()), start.startAt);
    if (!this.spectator) for (let tick = 1; tick <= this.inputDelayTicks; tick += 1) this.repeatLocal(tick);
    this.syncDiagnostics();
  }

  private setSeats(seats: readonly NetSeat[]): void {
    this.seats = [...seats];
    this.hasSeatTable = true;
    this.rings.setSeats(this.seats.map((seat) => seat.seat));
    this.options.emitSeats(this.seats);
  }

  private sendInputs(tick: number): void {
    this.sendFrames(this.rings.window(this.localSeat, tick));
  }

  private sendFrames(frames: readonly StampedFrame[]): void {
    if (frames.length === 0) return;
    try {
      this.options.send('net.inputs', {
        epoch: this.epoch,
        seat: this.localSeat,
        firstTick: frames[0]!.tick,
        frames: frames.map(({ seq, tick, axes, buttons }) => ({ seq, tick, axes, buttons })),
      });
    } catch (error) {
      this.drop('inputs', error);
    }
  }

  /**
   * Publish this seat's owned state. With `view` implemented this is one encode per recipient, each addressed with
   * `to` so the room unicasts it; without `view` it stays the single broadcast N2 shipped.
   */
  private publishState(tick: number): void {
    if (this.spectator) return;
    let batch;
    try {
      batch = encodeSeatState(this.visibility(), { epoch: this.epoch, tick, seq: ++this.stateSequence });
    } catch (error) {
      this.drop('state', error);
      return;
    }
    this.options.diagnostics.dropped += batch.failures;
    this.options.diagnostics.oversized += batch.oversized;
    for (const message of batch.messages) {
      try {
        this.options.send('net.state', message);
      } catch (error) {
        this.drop('state', error);
        return;
      }
    }
  }

  /** The visibility contract, with warn-once per kind for the whole match (a per-frame warning is a log flood). */
  private visibility(): VisibilityOptions {
    return {
      hooks: this.options.hooks,
      localSeat: this.localSeat,
      recipients: () =>
        this.seats.filter((seat) => seat.seat !== this.localSeat && !seat.spectator).map((seat) => seat.seat),
      warn: (kind, message) => this.warnOnce(kind, message),
    };
  }

  private warnOnce(kind: string, message: string): void {
    if (this.warned.has(kind)) return;
    this.warned.add(kind);
    (this.options.warn ?? console.warn)(message);
  }

  private publishChecksum(tick: number): void {
    const sum = fold(this.digest());
    this.options.send('net.checksum', { epoch: this.epoch, scope: 'shared', tick, sum });
    if (this.sums.own(tick, sum)) this.mismatch(tick);
  }

  private receiveInputs(message: { epoch: string; seat: number; firstTick: number; frames: InputFrame[] }): void {
    if (message.epoch !== this.epoch || message.seat === this.localSeat) return;
    for (const frame of message.frames) {
      this.rings.record({ ...frame, seat: message.seat });
      // No seat runs past this one's newest input, nor stamps further ahead than the longest delay.
      if (frame.tick > this.lastOwnTick + MAX_ADAPTIVE_DELAY_TICKS && !this.spectator) this.lost = true;
    }
    const newest = Math.max(...message.frames.map(({ tick }) => tick));
    this.timing.arrived(message.seat, newest, this.options.now(), this.currentTick + 1, this.wait.since);
  }

  private receiveState(message: {
    epoch: string;
    seat: number;
    seq: number;
    tick: number;
    to?: number;
    data: string;
  }): void {
    if (message.epoch !== this.epoch || message.seat === this.localSeat) return;
    // An addressed publish is one recipient's filtered copy. A room that broadcast it anyway must not hand seat A
    // the slice that was narrowed for seat B — that is the exact data `view` removed.
    if (message.to !== undefined && message.to !== this.localSeat) return;
    const last = this.lastAccepted.get(message.seat);
    if (last !== undefined && message.tick < last) {
      this.options.diagnostics.outOfOrderSnapshots += 1;
      this.syncDiagnostics();
      return;
    }
    let snapshot: Snapshot;
    try {
      snapshot = unpackJson<Snapshot>(decodeBase64(message.data));
    } catch (error) {
      this.drop('state', error);
      return;
    }
    this.lastAccepted.set(message.seat, message.tick);
    this.lastRemoteUpdateMs = this.options.now();
    // A published state is applied when the local simulation reaches its tick, never on arrival: applying a tick-6
    // slice while stepping tick 4 would clobber ticks the ring is about to replay.
    const pending = this.pendingStates.get(message.seat) ?? [];
    pending.push({ tick: message.tick, state: snapshot.state });
    while (pending.length > 8) pending.shift();
    this.pendingStates.set(message.seat, pending);
    this.syncDiagnostics();
  }

  /** Applies the newest slice at or before the local tick, however late, unless it matches the reconstruction. */
  private applyPublishedStates(tick: number): void {
    for (const [seat, pending] of this.pendingStates) {
      let newest: { tick: number; state: unknown } | undefined;
      while (pending.length > 0 && pending[0]!.tick <= tick) newest = pending.shift()!;
      if (!newest) continue;
      if (this.reconstructions.matches(seat, newest.tick, newest.state)) continue;
      // Restored late, the slice misses the inputs stepped since, so ask its owner for one on an exact tick as well.
      // With `view` the owner could not tell who asks, so it would never answer.
      if (!this.options.hooks.view) {
        this.options.diagnostics.desyncs += 1;
        if (newest.tick < tick) this.requestCopy('seat', seat);
      }
      this.options.hooks.restore?.({ tick: newest.tick, state: newest.state });
    }
  }

  private receiveChecksum(message: { epoch: string; scope: 'shared' | 'seat'; tick: number; sum: number }): void {
    if (message.epoch !== this.epoch || message.scope !== 'shared') return;
    if (this.sums.received(message.tick, message.sum)) this.mismatch(message.tick);
  }

  /**
   * A shared sum disagrees. The primary is the arbiter, so it records the disagreement and answers the request the
   * other seat sends; a non-primary seat asks for the primary's snapshot.
   */
  private mismatch(tick: number): void {
    if (tick <= this.resyncedAt) return;
    this.options.diagnostics.desyncs += 1;
    if (this.primarySeat() === this.localSeat) return;
    this.requestCopy('shared');
  }

  /** Stops at this tick and asks for the right state, unless repairs already failed too often this minute. */
  private requestCopy(scope: RecoveryScope, seat?: number): void {
    const nowMs = this.options.now();
    if (this.resync.wants(scope, seat) || this.recovery.tripped(nowMs)) return;
    this.resync.want(scope, seat, this.currentTick, nowMs);
    this.requestRecovery(scope, this.currentTick, seat);
  }

  /**
   * The arbiter answers with the state the checksum covered. A shared disagreement is about the whole state — the
   * shared sum folds every seat's words — so a shared answer carries each seat's owned state too, restored as given
   * (D-N2-6) by every seat but the one that owns it (#3424). It waits for the asked tick, where the requester holds.
   */
  private answerRecovery(message: { scope: RecoveryScope; tick: number; seat?: number }, from?: number): void {
    if (this.spectator) return;
    if (message.scope !== 'shared' && this.primarySeat() !== this.localSeat && message.seat !== this.localSeat) return;
    if (message.scope === 'shared' && this.primarySeat() !== this.localSeat) return;

    // A seat that waits for this one's input asks the same way. Input too old to resend means it lost the match.
    const rejoin = message.scope === 'seat' && message.seat === this.localSeat && !this.resendInputs(message.tick);
    if (!rejoin && message.tick > this.currentTick) {
      this.owed.push({ message, from });
      return;
    }

    let answer: { scope: RecoveryScope; seat?: number; snapshot?: MatchSnapshot; to?: number };
    if (rejoin || message.scope === 'shared') {
      // A shared answer is the one state payload that is deliberately not filtered (D-N5-4): a filtered shared truth
      // would give two recipients two different worlds while the checksum still compared them. The per-seat slices it
      // bundles are another matter — they are other seats' owned state, so a game with `view` does not ship them and
      // the requester keeps its own reconstruction instead (§3.9 limit 5).
      const bundled = this.options.hooks.view ? [] : this.seats;
      const seats = bundled.flatMap(({ seat }) => {
        const snapshot = this.options.hooks.capture?.({ seat });
        return snapshot ? [{ seat, snapshot }] : [];
      });
      const shared = this.options.hooks.capture?.({});
      const match = { seats, inputs: this.rings.after(this.currentTick), streams: this.streams?.snapshot() };
      answer = { scope: 'shared', snapshot: shared && { ...shared, match } };
    } else {
      const seat = message.seat ?? this.localSeat;
      answer = { scope: 'seat', seat, snapshot: this.recoverySlice(seat, from), to: from };
    }
    if (!answer.snapshot) return;

    try {
      this.options.send('net.recovery', {
        epoch: this.epoch,
        scope: answer.scope,
        tick: this.currentTick,
        ...(answer.seat === undefined ? {} : { seat: answer.seat }),
        ...(answer.to === undefined ? {} : { to: answer.to }),
        snapshot: encodeBase64(packJson(answer.snapshot, RECOVERY_BUDGET, 'recovery')),
      });
    } catch (error) {
      this.drop('recovery', error);
    }
  }

  /** Sends this seat's input again from `tick` on. False when that tick has left the history. */
  private resendInputs(tick: number): boolean {
    if (tick > this.lastOwnTick) return true;
    if (!this.rings.frameFor(this.localSeat, tick)) return false;
    const frames = this.rings.after(tick - 1).filter((frame) => frame.seat === this.localSeat);
    for (let at = 0; at < frames.length; at += FRAMES_PER_MESSAGE) {
      this.sendFrames(frames.slice(at, at + FRAMES_PER_MESSAGE));
    }
    return true;
  }

  /**
   * A `seat`-scope snapshot as the requester may receive it (D-N5-4). A game without `view` gets the raw slice it
   * always got; with `view`, only the slice's owner can say what a recipient may have, and it says it through
   * `view(requester)` — an answer computed any other way would be exactly the copy `view` removed.
   */
  private recoverySlice(subject: number, requester: number | undefined): Snapshot | undefined {
    if (typeof this.options.hooks.view !== 'function') return this.options.hooks.capture?.({ seat: subject });
    if (subject !== this.localSeat) {
      this.options.diagnostics.dropped += 1;
      this.warnOnce('view', `gm.net refused a seat ${subject} recovery answer: only its owner can filter it`);
      return undefined;
    }
    if (requester === undefined) {
      this.options.diagnostics.dropped += 1;
      this.warnOnce(
        'view',
        'gm.net refused a seat recovery answer: the requesting seat is unknown, so it cannot be filtered',
      );
      return undefined;
    }
    return payloadFor(this.visibility(), requester);
  }

  private applyRecovery(message: RecoveryAnswer): void {
    if (message.to !== undefined && message.to !== this.localSeat) return;
    this.recovery.settle(message.scope, message.seat);
    if (message.snapshot === undefined) return;
    let snapshot: MatchSnapshot;
    try {
      snapshot = unpackJson<MatchSnapshot>(decodeBase64(message.snapshot));
    } catch (error) {
      this.drop('recovery', error);
      return;
    }
    const { tick, scope, seat } = message;
    const copy: StateCopy = { tick, scope, seat, snapshot };
    // No seat runs past this one's newest input, so a copy from later belongs to a match this client has lost.
    if (scope === 'shared' && tick > this.lastOwnTick) this.rejoin(copy);
    else if (!this.resync.wants(scope, seat)) return;
    else if (tick > this.currentTick) this.resync.keep(copy);
    else this.restoreCopy(copy);
  }

  /** Restores a copy of the match, normally on the very tick it was taken. */
  private restoreCopy(copy: StateCopy, withOwnSeat = false): void {
    const { tick, state, match } = copy.snapshot;
    if (match?.streams) this.streams?.restore(match.streams);
    this.options.hooks.restore?.({ tick, state });
    for (const { seat, snapshot } of match?.seats ?? []) {
      if (seat !== this.localSeat || withOwnSeat) this.options.hooks.restore?.(snapshot);
    }
    this.resync.settle(copy.scope, copy.seat);
    this.recovery.recordResync(this.options.now(), copy.tick < this.currentTick);
    // Sums and slices from before this tick describe the state that was just replaced.
    this.resyncedAt = this.currentTick;
    this.sums.clear();
    for (const seat of copy.scope === 'shared' ? this.peers() : [copy.seat!]) {
      this.pendingStates.set(
        seat,
        (this.pendingStates.get(seat) ?? []).filter((slice) => slice.tick > copy.tick),
      );
      this.lastAccepted.set(seat, Math.max(this.lastAccepted.get(seat) ?? 0, copy.tick + 1));
    }
    this.syncDiagnostics();
  }

  /** Takes over the match at the copy's tick, with the input every seat (this one too) had already sent past it. */
  private rejoin(copy: StateCopy): void {
    this.lost = false;
    this.currentTick = copy.tick;
    this.lastOwnTick = copy.tick;
    for (const frame of copy.snapshot.match?.inputs ?? []) {
      this.rings.record(frame);
      if (frame.seat === this.localSeat) this.lastOwnTick = Math.max(this.lastOwnTick, frame.tick);
    }
    this.inputSequence = this.lastOwnTick;
    this.restoreCopy(copy, true);
    this.options.resetClock(copy.tick);
  }

  private requestRecovery(scope: RecoveryScope, tick: number, seat?: number): void {
    const request = this.recovery.request(scope, tick, this.options.now(), seat);
    if (!request) return;
    try {
      this.options.send('net.recovery.request', {
        epoch: this.epoch,
        scope: request.scope,
        tick: request.tick,
        ...(request.seat === undefined ? {} : { seat: request.seat }),
      });
    } catch (error) {
      this.drop('recovery', error);
    }
    this.syncDiagnostics();
  }

  private primarySeat(): number {
    return this.currentPrimarySeat ?? 0;
  }

  private drop(label: string, error: unknown): void {
    this.options.diagnostics.dropped += 1;
    if (this.warnings > 0) return;
    this.warnings += 1;
    (this.options.warn ?? console.warn)(`gm.net dropped an oversized ${label} payload: ${String(error)}`);
  }

  private syncDiagnostics(): void {
    const diagnostics = this.options.diagnostics;
    diagnostics.epoch = this.epoch;
    diagnostics.tick = this.currentTick;
    diagnostics.inputGaps = this.rings.inputGaps;
    diagnostics.lateInputs = this.rings.lateInputs;
    diagnostics.clockOffsetMs = this.clock.offsetMs;
    diagnostics.localResponseMs = Math.round((this.timing.delayTicks * 1000) / 60);
    diagnostics.stalls = this.wait.waits;
    diagnostics.remoteUpdateMs =
      this.lastRemoteUpdateMs === 0 ? 0 : Math.max(0, Math.round(this.options.now() - this.lastRemoteUpdateMs));
    diagnostics.recoveries = this.recovery.recoveries;
    diagnostics.hardResyncs = this.recovery.hardResyncs;
    diagnostics.desynced = this.recovery.desynced;
  }

  /** Feeds a scripted clock sample in; the loopback harness and the room's `pong` both land here. */
  sampleClock(sample: ClockSample): void {
    this.clock.sample(sample);
    this.syncDiagnostics();
  }

  /** The offset the last clock sample settled on. */
  get offsetMs(): number {
    return this.clock.offsetMs;
  }
}

import type { OneLeadsPlay, MultiplayerManifest } from '../manifest.js';
import type { OneLeadsGame } from '../play.js';
import type { Seat } from '../seats.js';
import type { Session } from '../session.js';
import { INPUT, SNAPSHOT } from './channels.js';
import { pack, unpack } from './frames.js';

/** Each input travels this many times, so that a lost message does not lose a press. */
const INPUT_REPEATS = 8;
const KEPT_SNAPSHOTS = 12;

interface Input {
  readonly step: number;
  readonly bytes: Uint8Array;
}

interface Snapshot {
  readonly step: number;
  /** For each seat, the step of the last input that is in this snapshot. */
  readonly used: readonly (readonly [Seat, number])[];
  readonly state: Uint8Array;
}

/**
 * Runs a one-leads game on a session in the simplest way that is right. Call `frame` 60 times a second. Smoothing goes by
 * the step of the snapshots and not by their arrival, so jitter does not show.
 */
export class OneLeadsRunner {
  /** Leader: the last step it led. */
  step = 0;
  /** Everybody else: the step of the newest snapshot. */
  get newestStep(): number {
    return this.snapshots.at(-1)?.step ?? 0;
  }
  private readonly play: OneLeadsPlay;
  private matchId: string | undefined;
  private connected = true;
  private snapshots: Snapshot[] = [];
  /** Leader: the inputs that arrived and are not used yet, and the last one used, for each seat. */
  private arrived = new Map<Seat, Input[]>();
  private used = new Map<Seat, number>();
  private publishedAt = -Infinity;
  /** Everybody else: the own inputs the leader may not have used, and the step that is on the screen. */
  private own: Input[] = [];
  private inputStep = 0;
  private shownStep = 0;
  private lastTarget = 0;
  private framesAtTarget = 0;

  constructor(
    private readonly session: Session,
    readonly game: OneLeadsGame,
    manifest: MultiplayerManifest,
  ) {
    if (manifest.play.way !== 'one-leads') throw new Error('The manifest does not say one-leads');
    if (manifest.play.whenLeaderLeaves === 'hand-over' && !game.takeOver)
      throw new Error("whenLeaderLeaves 'hand-over' needs takeOver");
    this.play = manifest.play;
    session.on('start', ({ match }) => {
      if (match.id === this.matchId) this.jump();
      else {
        this.matchId = match.id;
        this.reset();
        game.begin(match, { mySeat: session.mySeat, send: (...message) => session.send(...message) });
      }
      session.gameOpened();
    });
    session.on('leader', ({ seat, previous }) => {
      if (previous === null || seat !== session.mySeat || session.match?.id !== this.matchId) return;
      const latest = this.snapshots.at(-1);
      this.used = new Map(latest?.used);
      this.arrived.clear();
      game.takeOver?.(latest?.state ?? null);
      this.jump();
    });
    session.on('connection', ({ connected }) => (this.connected = connected));
    session.on('seats', (seats) => game.seats?.(seats));
    session.on('end', ({ why }) => {
      this.matchId = undefined;
      game.end?.(why);
    });
    session.on('message', (message) => {
      if (message.channel === INPUT) this.receiveInputs(message.from, message.data);
      else if (message.channel === SNAPSHOT) this.receiveSnapshot(message.from, message.data);
      else game.message?.(message);
    });
  }

  get leads(): boolean {
    return this.session.mySeat !== null && this.session.leader === this.session.mySeat;
  }

  frame(): void {
    if (!this.session.match || this.session.match.id !== this.matchId || !this.connected) return;
    const target = this.session.clock().step;
    if (this.leads) this.lead(target);
    else {
      if (this.session.mySeat !== null) this.sendInputs(target);
      this.show(target);
    }
  }

  private reset(): void {
    this.step = 0;
    this.snapshots = [];
    this.arrived.clear();
    this.used.clear();
    this.publishedAt = -Infinity;
    this.own = [];
    this.inputStep = 0;
    this.shownStep = 0;
    this.lastTarget = 0;
    this.framesAtTarget = 0;
  }

  /** What happened without this device is not made up for: the match goes on from now. */
  private jump(): void {
    this.step = Math.max(this.step, this.session.clock().step);
    this.inputStep = Math.max(this.inputStep, this.step);
  }

  private lead(target: number): void {
    while (this.step < target) {
      this.step += 1;
      const inputs = new Map<Seat, readonly Uint8Array[]>();
      const mine = this.session.mySeat!;
      for (const { seat, status } of this.session.seats) {
        if (seat === mine) inputs.set(seat, [this.game.input(this.step)]);
        else if (status === 'here' || status === 'away') inputs.set(seat, this.takeArrived(seat));
      }
      this.game.lead(this.step, inputs);
    }
    const { roomMs } = this.session.clock();
    if (target === 0 || roomMs - this.publishedAt < 1_000 / this.play.snapshotsPerSecond - 1) return;
    const header = { step: this.step, used: [...this.used] };
    if (this.session.send(SNAPSHOT, pack(header, this.game.snapshot())).ok) this.publishedAt = roomMs;
  }

  private takeArrived(seat: Seat): Uint8Array[] {
    const inputs = this.arrived.get(seat) ?? [];
    this.arrived.delete(seat);
    if (inputs.length > 0) this.used.set(seat, inputs.at(-1)!.step);
    return inputs.map(({ bytes }) => bytes);
  }

  private receiveInputs(from: Seat, data: Uint8Array): void {
    if (!this.leads) return;
    const { header } = unpack<readonly (readonly [number, readonly number[]])[]>(data);
    const inputs = this.arrived.get(from) ?? [];
    for (const [step, bytes] of header) {
      if (step > (inputs.at(-1)?.step ?? this.used.get(from) ?? 0))
        inputs.push({ step, bytes: Uint8Array.from(bytes) });
    }
    this.arrived.set(from, inputs);
  }

  private sendInputs(target: number): void {
    if (this.inputStep >= target) return;
    this.inputStep = Math.max(this.inputStep, target - INPUT_REPEATS);
    while (this.inputStep < target) {
      this.inputStep += 1;
      this.own.push({ step: this.inputStep, bytes: this.game.input(this.inputStep) });
    }
    const recent = this.own.slice(-INPUT_REPEATS).map(({ step, bytes }) => [step, [...bytes]] as const);
    this.session.send(INPUT, pack(recent), { to: 'leader' });
  }

  private receiveSnapshot(from: Seat, data: Uint8Array): void {
    if (from !== this.session.leader || this.leads) return;
    const { header, body } = unpack<Omit<Snapshot, 'state'>>(data);
    if (header.step < this.newestStep) return;
    if (header.step === this.newestStep) this.snapshots.pop();
    this.snapshots.push({ ...header, state: body });
    if (this.snapshots.length > KEPT_SNAPSHOTS) this.snapshots.shift();
    const used = header.used.find(([seat]) => seat === this.session.mySeat)?.[1] ?? 0;
    this.own = this.own.filter(({ step }) => step > used);
  }

  /** Shows the match two snapshots late, so that there is nearly always one on each side of what is shown. */
  private show(target: number): void {
    const newest = this.snapshots.at(-1);
    if (!newest) return;
    const late = Math.ceil((2 * this.play.stepsPerSecond) / this.play.snapshotsPerSecond);
    this.framesAtTarget = target === this.lastTarget ? this.framesAtTarget + 1 : 0;
    this.lastTarget = target;
    /* In a pause the steps stand still, and the picture still has to reach the last one. */
    this.shownStep = Math.min(newest.step, Math.max(this.shownStep, target - late + this.framesAtTarget));
    const newer = this.snapshots.find(({ step }) => step >= this.shownStep) ?? newest;
    const older = this.snapshots.filter(({ step }) => step <= this.shownStep).at(-1) ?? newer;
    const span = newer.step - older.step;
    const amount = span === 0 ? 1 : (this.shownStep - older.step) / span;
    this.game.show({ older: older.state, newer: newer.state, amount });
    this.game.predict?.(
      newest.state,
      this.own.map(({ bytes }) => bytes),
    );
  }
}

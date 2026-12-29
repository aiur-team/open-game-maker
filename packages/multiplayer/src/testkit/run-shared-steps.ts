import type { SharedStepsGame } from '../play.js';
import type { MultiplayerManifest } from '../manifest.js';
import type { Seat } from '../seats.js';
import type { Session } from '../session.js';
import { CHECK, INPUT } from './channels.js';
import { pack, unpack } from './frames.js';

const NOTHING = new Uint8Array();
/** Two digests a second at 60 steps, as in the live SDK. */
const CHECK_EVERY_STEPS = 30;

interface CopyHeader {
  readonly step: number;
  /** Inputs that are here for steps after the copy: step, seat and bytes. */
  readonly inputs: readonly (readonly [number, Seat, readonly number[]])[];
}

/** Runs a shared-steps game on a session in the simplest way that is right. Call `frame` 60 times a second. */
export class SharedStepsRunner {
  /** The last step this device has played. */
  step = 0;
  /** How often the leader's match was different from this one. Each time a copy repairs it. */
  repairs = 0;
  private inputs = new Map<number, Map<Seat, Uint8Array>>();
  /** What was here before this device was away. Only of use when nobody has a copy. */
  private before = new Map<number, Map<Seat, Uint8Array>>();
  private digests = new Map<number, number>();
  private nextInput = 1;
  private waitsForCopy = false;
  private matchId: string | undefined;
  private readonly delay: number;

  constructor(
    private readonly session: Session,
    readonly game: SharedStepsGame,
    manifest: MultiplayerManifest,
    private readonly stepped: (step: number, digest: number) => void = () => undefined,
  ) {
    if (manifest.play.way !== 'shared-steps') throw new Error('The manifest does not say shared-steps');
    this.delay = manifest.play.inputDelaySteps;
    session.on('start', ({ match, waitForCopy }) => {
      if (match.id !== this.matchId) {
        this.matchId = match.id;
        this.step = 0;
        this.nextInput = 1;
        this.inputs.clear();
        this.digests.clear();
        game.begin(match, { mySeat: session.mySeat, send: (...message) => session.send(...message) });
      }
      this.waitsForCopy = waitForCopy;
      if (waitForCopy) {
        this.before = this.inputs;
        this.inputs = new Map();
      }
      session.gameOpened();
    });
    /* Without a connection nothing goes on: the others would not know of it. `start` ends this. */
    session.on('connection', ({ connected }) => (this.waitsForCopy ||= !connected));
    session.on('copy-wanted', ({ ticket }) => session.giveCopy(ticket, this.copy()));
    session.on('copy', ({ data }) => this.takeCopy(data));
    session.on('seats', (seats) => game.seats?.(seats));
    session.on('end', ({ why }) => {
      this.matchId = undefined;
      game.end?.(why);
    });
    session.on('message', (message) => {
      if (message.channel === INPUT) this.receiveInput(message.from, message.data);
      else if (message.channel === CHECK) this.compare(unpack<{ step: number; digest: number }>(message.data).header);
      else game.message?.(message);
    });
  }

  frame(): void {
    const { match } = this.session;
    if (!match || match.id !== this.matchId || this.waitsForCopy) return;
    const target = this.session.clock().step;
    if (this.plays) this.sendInputs(target + this.delay);
    while (this.step < target && !this.waitsForCopy) {
      const inputs = this.inputsFor(this.step + 1);
      if (!inputs) return;
      this.play(inputs);
    }
  }

  private get plays(): boolean {
    const { match, mySeat } = this.session;
    return mySeat !== null && match?.seats.includes(mySeat) === true;
  }

  private sendInputs(until: number): void {
    const seat = this.session.mySeat!;
    for (; this.nextInput <= until; this.nextInput += 1) {
      const input = this.game.input(this.nextInput);
      /* Refused: the same step is tried again in the next frame, so the others never miss one. */
      if (!this.session.send(INPUT, pack({ step: this.nextInput }, input)).ok) return;
      this.keep(this.nextInput, seat, input);
    }
  }

  private receiveInput(from: Seat, data: Uint8Array): void {
    const { header, body } = unpack<{ step: number }>(data);
    if (header.step > this.step || this.waitsForCopy) this.keep(header.step, from, body);
  }

  private keep(step: number, seat: Seat, input: Uint8Array): void {
    const inputs = this.inputs.get(step) ?? new Map<Seat, Uint8Array>();
    this.inputs.set(step, inputs);
    if (!inputs.has(seat)) inputs.set(seat, input);
  }

  /** Every playing seat's input for a step, or `undefined` while one is missing. */
  private inputsFor(step: number): Map<Seat, Uint8Array> | undefined {
    const here = this.inputs.get(step);
    const complete = new Map<Seat, Uint8Array>();
    for (const seat of this.session.match?.seats ?? []) {
      const status = this.session.seats[seat]?.status;
      const input = here?.get(seat) ?? (status === 'given-up' ? NOTHING : undefined);
      if (!input) return undefined;
      complete.set(seat, input);
    }
    return complete;
  }

  private play(inputs: Map<Seat, Uint8Array>): void {
    this.step += 1;
    this.game.step(this.step, inputs);
    this.inputs.delete(this.step);
    const digest = this.game.digest() >>> 0;
    this.stepped(this.step, digest);
    if (this.step % CHECK_EVERY_STEPS !== 0) return;
    const expected = this.digests.get(this.step);
    if (this.session.leader === this.session.mySeat && this.plays) {
      this.session.send(CHECK, pack({ step: this.step, digest }));
    } else if (expected !== undefined) this.compare({ step: this.step, digest: expected }, digest);
    else this.digests.set(this.step, digest);
  }

  /** The leader's digest against this device's own, whichever is known first. */
  private compare({ step, digest }: { step: number; digest: number }, own = this.digests.get(step)): void {
    if (this.waitsForCopy) return;
    if (own === undefined) {
      if (step > this.step) this.digests.set(step, digest);
      return;
    }
    this.digests.delete(step);
    if (own === digest) return;
    this.repairs += 1;
    this.waitsForCopy = true;
    this.session.requestCopy();
  }

  private copy(): Uint8Array {
    const inputs = [...this.inputs].flatMap(([step, seats]) =>
      [...seats].map(([seat, input]) => [step, seat, [...input]] as const),
    );
    return pack({ step: this.step, inputs } satisfies CopyHeader, this.game.save());
  }

  private takeCopy(data: Uint8Array | null): void {
    this.waitsForCopy = false;
    const own = this.session.mySeat;
    const since = this.inputs;
    this.inputs = data ? new Map() : this.before;
    this.before = new Map();
    if (data) {
      const { header, body } = unpack<CopyHeader>(data);
      this.digests.clear();
      this.step = header.step;
      this.game.load(body);
      for (const [step, seat, input] of header.inputs) this.keep(step, seat, Uint8Array.from(input));
    }
    for (const [step, seats] of since) {
      if (step <= this.step) continue;
      for (const [seat, input] of seats) this.keep(step, seat, input);
    }
    this.nextInput = this.step + 1;
    while (own !== null && this.inputs.get(this.nextInput)?.has(own)) this.nextInput += 1;
  }
}

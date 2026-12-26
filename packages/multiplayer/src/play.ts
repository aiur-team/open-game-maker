import type { Message, SendOptions, SendResult } from './channels.js';
import type { Seat, SeatInfo } from './seats.js';
import type { EndReason, Match } from './session.js';

/** What a game may send by itself, on the channels of its manifest. */
export interface GameLink {
  readonly mySeat: Seat | null;
  send(channel: string, data: Uint8Array, options?: SendOptions): SendResult;
}

interface MultiplayerGame {
  /** A new match, or the running one that this device enters. */
  begin(match: Match, link: GameLink): void;
  /** What this player does now. The bytes mean something to the game alone. An empty array means nothing. */
  input(step: number): Uint8Array;
  seats?(seats: readonly SeatInfo[]): void;
  message?(message: Message): void;
  end?(why: EndReason): void;
}

/**
 * Shared steps: the same start, the same inputs and the same steps give the same match on every device. So `step` must
 * not read the time, the device's own random numbers, `mySeat` or anything a `message` brought.
 */
export interface SharedStepsGame extends MultiplayerGame {
  /** One step. `inputs` has every playing seat, lowest first; a seat that was given up has an empty input. */
  step(step: number, inputs: ReadonlyMap<Seat, Uint8Array>): void;
  /** The whole match, for a device that was away or watches. */
  save(): Uint8Array;
  load(copy: Uint8Array): void;
  /** A 32-bit number that differs when the match differs. */
  digest(): number;
}

export interface SnapshotView {
  readonly older: Uint8Array;
  readonly newer: Uint8Array;
  /** Where between the two this frame lies, from 0 (`older`) to 1 (`newer`). */
  readonly amount: number;
}

/** One leads: `lead` and `snapshot` run on the leader's device alone, `show` and `predict` on all others. */
export interface OneLeadsGame extends MultiplayerGame {
  /**
   * One step of the real match. `inputs` has the new inputs of each seat, oldest first; none when nothing arrived.
   * `step` never goes back, but it jumps after a change of the leader.
   */
  lead(step: number, inputs: ReadonlyMap<Seat, readonly Uint8Array[]>): void;
  /** Everything another device needs to show the match and to lead it from here. */
  snapshot(): Uint8Array;
  show(view: SnapshotView): void;
  /** Shows this device's own player ahead of `latest`: apply `unseen`, the own inputs the leader has not used yet. */
  predict?(latest: Uint8Array, unseen: readonly Uint8Array[]): void;
  /** This device leads from now on. `latest` is `null` if no snapshot ever arrived. Needed for `hand-over`. */
  takeOver?(latest: Uint8Array | null): void;
}

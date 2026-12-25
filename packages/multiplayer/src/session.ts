import type { Message, SendOptions, SendResult } from './channels.js';
import type { Seat, SeatInfo } from './seats.js';

export interface Match {
  /** New for every match. A message of another match is never delivered. */
  readonly id: string;
  /** The same number on every device, for the game's shared random numbers. */
  readonly seed: number;
  /** The seats that play, lowest first. A seat that somebody takes later is in the next `seats` event. */
  readonly seats: readonly Seat[];
}

export interface RoomClock {
  /** The room's time in milliseconds, the same moment on every device. */
  readonly roomMs: number;
  /** The step the match has reached. It stands still during a pause and never goes back. */
  readonly step: number;
  readonly roundTripMs: number;
}

export type EndReason =
  /** The leader said that the game is over. */
  | 'finished'
  /** The leader left, and this game cannot hand the lead over. */
  | 'leader-left'
  /** Every player is gone. */
  | 'nobody-left';

export type CloseReason =
  /** This player left. */
  | 'left'
  /** The player came back after the seat was given up, and the match still runs. */
  | 'too-late'
  | 'room-closed';

export interface SessionEvents {
  /** The whole table, after every change of it. */
  seats: readonly SeatInfo[];
  /** Who leads now. `previous` is `null` when a match starts. */
  leader: { readonly seat: Seat; readonly previous: Seat | null };
  /**
   * A match begins here, or this device enters a running one: as a late player, as a watcher or because it was away.
   * A second `start` of the same match means that messages were lost in between. With shared steps `waitForCopy` is then
   * true, and the device must not go on before `copy` arrives. Where one leads, the next snapshot has everything. Code
   * that can use neither has to begin anew.
   */
  start: { readonly match: Match; readonly waitForCopy: boolean };
  /** Answer with `giveCopy`: somebody needs the match as this device has it. */
  'copy-wanted': { readonly ticket: number };
  /** What `giveCopy` got from another device. `null`: nobody has more than you, so go on with what you have. */
  copy: { readonly data: Uint8Array | null };
  message: Message;
  /** Everybody plays up to `step` and no further. `by` is `null` when the room waits for a missing player. */
  pause: { readonly step: number; readonly by: Seat | null };
  /** The match goes on at the room's time `at`, with the step after `step`. */
  resume: { readonly step: number; readonly at: number };
  end: { readonly matchId: string; readonly why: EndReason };
  /**
   * The connection of this device. The module comes back by itself, but what was on its way is lost: a break that costs
   * nothing is not reported. After `connected: true` a running match goes on with
   * `start`, and until then `send` refuses: what was made for the time before is out of date. A match that ended
   * meanwhile brings `end`.
   */
  connection: { readonly connected: boolean };
  /** This device is out of the room for good. */
  closed: { readonly why: CloseReason };
}

/**
 * One device in one room. The module implements it, an engine shim translates it, and a game never sees what is below:
 * no sockets, no retries, no reconnecting.
 *
 * Events and reliable messages reach a device in one common order, and two devices see the messages of a third in the
 * same order relative to its seat's changes. Shared steps depend on it: when a seat is given up, every device has the
 * same last input of it.
 */
export interface Session {
  /** `null` for a watcher. */
  readonly mySeat: Seat | null;
  readonly seats: readonly SeatInfo[];
  readonly leader: Seat | null;
  /** `null` in the lobby. */
  readonly match: Match | null;
  readonly paused: boolean;
  clock(): RoomClock;

  setReady(ready: boolean): void;
  /** Asks for a match. The room starts it when enough players are here and all of them are ready. */
  requestStart(): void;
  /** This device's game has loaded the match and takes messages. Say it once after every `start`. */
  gameOpened(): void;
  /**
   * Lets nobody new into the running match, whatever `lateJoin` says, or lets them in again. Who has a seat can still
   * come back to it. Only the leader's word counts, and only until the match ends.
   */
  refuseNewcomers(refuse: boolean): void;
  /** Asks for a pause for everybody. */
  requestPause(): void;
  /** Ends it: the player who paused, or anybody once that player is gone or only two play. */
  requestResume(): void;
  /** The game is over. Only the leader's word counts. Reliable messages sent before it still arrive first. */
  requestEnd(): void;
  /** Leaves on purpose. The seat is given up at once. */
  leave(): void;

  send(channel: string, data: Uint8Array, options?: SendOptions): SendResult;
  giveCopy(ticket: number, data: Uint8Array): void;
  /** This device's match went wrong. The `copy` event brings one from a device that has it right, the leader first. */
  requestCopy(): void;

  /** Returns the function that stops listening. */
  on<Name extends keyof SessionEvents>(name: Name, listener: (event: SessionEvents[Name]) => void): () => void;
}

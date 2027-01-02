import { MATCH_RUNNING_STATUS, type JoinRejection, type NetSeat } from '@ogm/contracts';

import { isFree, seatOfUser, seatsSnapshot } from './seats.js';
import type { GameRoomState, SeatState } from './state.js';

/** Why a join is refused, and the status that goes with it. */
type Refusal = { why: JoinRejection; status: number };

const FULL_STATUS = 429;
const seatTaken = (seat: number): Refusal => ({ why: { code: 'SEAT_TAKEN', seat }, status: 409 });

/**
 * Whose place an empty seat is (#3857).
 *
 * A forfeit holds a seat for the rest of its match. Without a match there is nothing to forfeit, so the room empties the
 * seat of a player who is gone: it holds up nobody's start, and the same account finds its place here when it returns.
 */
export class KeptSeats {
  /** By account. `left` is a player who went on purpose; the others only ran out of time and may still come back. */
  private readonly places = new Map<string, { seat: number; left: boolean }>();

  /** `everybodyWaits`: each page of a match waits for the input of every seat (per-seat authority). */
  constructor(
    private readonly state: GameRoomState,
    private readonly everybodyWaits: boolean,
  ) {}

  /**
   * A new seat would stop such a match until its page has loaded, and end it when that page closes (#3875). The phase
   * does not count: a match goes on while its host is in the editor.
   */
  private get isClosed(): boolean {
    return this.everybodyWaits && this.state.epoch !== '';
  }

  remember(seat: SeatState, left: boolean): void {
    this.places.set(seat.userId, { seat: seat.seat, left });
  }

  /** The account is seated again. True when it had lost its seat before. */
  returned(userId: string): boolean {
    return this.places.delete(userId);
  }

  /** Whether this account lost a seat here and may come back. Nobody who was sent out may. */
  expects(userId: string): boolean {
    return this.places.has(userId);
  }

  get expectsSomebody(): boolean {
    return [...this.places.values()].some(({ left }) => !left);
  }

  /** Why a join is refused. Without a seat somebody may still watch, where the room lets him. */
  joinRefusal(
    userId: string,
    claim: { seat?: number; rulesetHash?: string },
    late: ReadonlySet<string>,
    mayWatch: boolean,
  ): Refusal | undefined {
    /* Equal, or either side absent, passes; only two different pins are a mismatch (#497 §3.9/S46). */
    const expected = this.state.rulesetHash;
    const claimed = claim.rulesetHash ?? '';
    if (expected !== '' && claimed !== '' && claimed !== expected) {
      return { why: { code: 'RULESET_MISMATCH', expected }, status: 409 };
    }
    const refused = this.refusal(userId, late);
    const own = seatOfUser(this.state, userId)?.seat;
    // Not with a seat of his own, even one he gave up: he would sit down on it again.
    const noSeat = own === undefined && this.openSeat(userId, this.state.epoch === '') === undefined;
    const watches = noSeat && (mayWatch || this.state.spectators.includes(userId));
    if (!watches && refused !== undefined && refused.status !== FULL_STATUS) return refused;
    if (claim.seat !== undefined && own !== claim.seat) return seatTaken(claim.seat);
    return watches ? undefined : refused;
  }

  /** Why this account would get no seat now. `late` are the players a running match has already passed. */
  refusal(userId: string, late: ReadonlySet<string>): Refusal | undefined {
    const held = seatOfUser(this.state, userId);
    if (held !== undefined && !held.forfeited && !late.has(userId)) return undefined;
    const why = { code: 'ROOM_FULL', max: this.state.maxPlayers } as const;
    // Whoever was sent out has no place here, and his page must not come back by itself.
    if (this.isClosed && (held === undefined || !held.forfeited || this.places.has(userId))) {
      const status = this.openSeat(userId, true) === undefined ? FULL_STATUS : MATCH_RUNNING_STATUS;
      return { why, status };
    }
    if (held !== undefined) return seatTaken(held.seat);
    return this.seatFor(userId) ? undefined : { why, status: FULL_STATUS };
  }

  /** The empty seat this account gets now. */
  seatFor(userId: string): SeatState | undefined {
    return this.isClosed ? undefined : this.openSeat(userId, this.state.epoch === '');
  }

  /**
   * The account's own seat from before, else one that is nobody's place. Once the lobby has no other, a newcomer gets an
   * absent player's, but never the owner's, or he could not get back into his own room. During a match, `inLobby` looks
   * ahead to the lobby after it, where the seats given up in the match are free again.
   */
  private openSeat(userId: string, inLobby: boolean): SeatState | undefined {
    const ahead = inLobby && this.state.epoch !== '';
    const free = [...this.state.seats].filter(
      (seat) => isFree(seat) || (ahead && (seat.forfeited || seat.userId === userId)),
    );
    const own = this.places.get(userId)?.seat;
    const open = free.find(({ seat }) => seat === own) ?? free.find(({ seat }) => !this.isKept(seat, inLobby));
    if (open !== undefined || !inLobby) return open;
    return free.find(({ seat }) => !this.isKept(seat, inLobby, this.state.ownerId));
  }

  /** Whether this seat is an absent player's place, or that of `userId` alone. */
  isKept(seat: number, inLobby = this.state.epoch === '', userId?: string): boolean {
    return [...this.places].some(
      ([account, place]) => place.seat === seat && !(inLobby && place.left) && (userId ?? account) === account,
    );
  }
}

/**
 * The table with one player in it. The others' games forgot his choices with the emptied seat, and a game sends them
 * again when somebody new sits down: a page that comes back gets this first, and then everybody else arrives.
 */
export function onlySeatOf(state: GameRoomState, userId: string): NetSeat[] {
  const nobody = { userId: '', name: '', connected: false, ready: false, forfeited: false };
  return seatsSnapshot(state).map((seat) => (seat.userId === userId ? seat : { ...seat, ...nobody }));
}

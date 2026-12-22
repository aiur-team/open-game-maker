import type { JoinRejection, NetSeat } from '@ogm/contracts';

import { isFree, seatOfUser, seatsSnapshot } from './seats.js';
import type { GameRoomState, SeatState } from './state.js';

type SeatRefusal = Extract<JoinRejection, { code: 'SEAT_TAKEN' | 'ROOM_FULL' }>;

/**
 * Whose place an empty seat is (#3857).
 *
 * A forfeit holds a seat for the rest of its match. Without a match there is nothing to forfeit, so the room empties the
 * seat of a player who is gone: it holds up nobody's start, and the same account finds its place here when it returns.
 */
export class KeptSeats {
  /** By account. `left` is a player who went on purpose; the others only ran out of time and may still come back. */
  private readonly places = new Map<string, { seat: number; left: boolean }>();

  constructor(private readonly state: GameRoomState) {}

  remember(seat: SeatState, left: boolean): void {
    this.places.set(seat.userId, { seat: seat.seat, left });
  }

  /** The account is seated again. True when it had lost its seat before. */
  returned(userId: string): boolean {
    return this.places.delete(userId);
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
  ): JoinRejection | undefined {
    /* Equal, or either side absent, passes; only two different pins are a mismatch (#497 §3.9/S46). */
    const expected = this.state.rulesetHash;
    const claimed = claim.rulesetHash ?? '';
    if (expected !== '' && claimed !== '' && claimed !== expected) return { code: 'RULESET_MISMATCH', expected };
    const refused = this.refusal(userId, late);
    if (refused?.code === 'SEAT_TAKEN') return refused;
    if (claim.seat !== undefined && seatOfUser(this.state, userId)?.seat !== claim.seat) {
      return { code: 'SEAT_TAKEN', seat: claim.seat };
    }
    return mayWatch || this.state.spectators.includes(userId) ? undefined : refused;
  }

  /** Why this account would get no seat now. `late` are the players a running match has already passed. */
  refusal(userId: string, late: ReadonlySet<string>): SeatRefusal | undefined {
    const held = seatOfUser(this.state, userId);
    if (held !== undefined && !held.forfeited && !late.has(userId)) return undefined;
    // A match started without this account: the others would now wait for its input.
    const missed = this.state.epoch === '' ? undefined : this.places.get(userId);
    const lost = held ?? missed;
    if (lost !== undefined) return { code: 'SEAT_TAKEN', seat: lost.seat };
    return this.seatFor(userId) ? undefined : { code: 'ROOM_FULL', max: this.state.maxPlayers };
  }

  /**
   * The empty seat this account gets: its own from before, else one that is nobody's place. Once the lobby has no other,
   * a newcomer gets an absent player's, but never the owner's, or he could not get back into his own room.
   */
  seatFor(userId: string): SeatState | undefined {
    const free = [...this.state.seats].filter(isFree);
    const own = this.places.get(userId)?.seat;
    const open = free.find(({ seat }) => seat === own) ?? free.find(({ seat }) => !this.isKept(seat));
    if (open !== undefined || this.state.epoch !== '') return open;
    return free.find(({ seat }) => !this.isKept(seat, this.state.ownerId));
  }

  /** Whether this seat is an absent player's place, or that of `userId` alone. */
  isKept(seat: number, userId?: string): boolean {
    const lobby = this.state.epoch === '';
    return [...this.places].some(
      ([account, place]) => place.seat === seat && !(lobby && place.left) && (userId ?? account) === account,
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

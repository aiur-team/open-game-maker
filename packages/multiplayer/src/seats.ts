/** A place in the room, counted from 0. It stays the same for as long as the player holds it. */
export type Seat = number;

/**
 * - `empty`: free.
 * - `here`: connected.
 * - `away`: the connection is lost, and the seat waits for the same player.
 * - `given-up`: the player left or did not come back in time. The seat stays closed until the match ends.
 */
export type SeatStatus = 'empty' | 'here' | 'away' | 'given-up';

export interface SeatInfo {
  readonly seat: Seat;
  readonly name: string;
  readonly status: SeatStatus;
  readonly ready: boolean;
  /**
   * The seat's game has loaded the running match and takes messages: it said `gameOpened`. A seat can be `here` long
   * before that. False again as soon as its connection breaks, because messages to it are lost from then on, and until
   * its game has opened the match anew.
   */
  readonly gameOpen: boolean;
}

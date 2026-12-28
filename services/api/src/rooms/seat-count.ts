import { LIMITS } from '@ogm/contracts';

/** A seat count a client asked for, kept within what a room can hold. */
export function seatCount(asked: number | undefined, fallback: number = LIMITS.maxPlayersDefault): number {
  return Math.min(Math.max(Math.floor(asked ?? fallback), 1), LIMITS.maxPlayersCeiling);
}

import { z } from 'zod';

import { MAX_PLAYERS } from './input.js';

/** Show a subtle loading ring only after this wait; shorter pauses stay invisible (#3881). */
export const WAIT_RING_AFTER_MS = 300;
/** Name the late player(s) once a wait lasts at least this long (#3881). */
export const WAIT_LABEL_AFTER_MS = 1_000;

/** "Waiting for Ann", "Waiting for Ann and Bo", "Waiting for Ann, Bo and Cy". A seat without a name is "Player <n>". */
export function formatWaitingLabel(
  waitingSeats: readonly number[],
  seats: readonly { seat: number; name: string }[] = [],
): string {
  const names = waitingSeats.map(
    (seat) => seats.find((entry) => entry.seat === seat)?.name.trim() || `Player ${seat + 1}`,
  );
  if (names.length === 0) return '';
  if (names.length === 1) return `Waiting for ${names[0]}`;
  return `Waiting for ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** The seats whose input the match waits for now; empty once it runs again (#3881). The app draws the wait. */
export const netWaitingPayloadSchema = z.looseObject({
  seats: z
    .array(
      z
        .number()
        .int()
        .min(0)
        .max(MAX_PLAYERS - 1),
    )
    .max(MAX_PLAYERS),
});

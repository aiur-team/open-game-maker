import type { NetServerMessage } from '@ogm/contracts/browser';

import type { RoomStore } from './room-store';

/**
 * Takes a game out of a match that ended while its page was away (#3857).
 *
 * The game has to leave it before it hears of its seat: it refuses another seat during a match, and the match's pause
 * would hold the next one, too.
 */
export function missedEnd(tellGame: (t: string, payload: unknown) => void) {
  /** The match the game is in. */
  let epoch: string | undefined;
  return {
    heard(message: NetServerMessage): void {
      if (message.t === 'net.start') epoch = message.epoch;
      if (message.t === 'net.epoch.end' || message.t === 'net.start.cancel') epoch = undefined;
    },
    entered(next: RoomStore, previous?: RoomStore): void {
      if (next.you === previous?.you || epoch === undefined || epoch === next.epochAtWelcome) return;
      tellGame('net.resume', { epoch });
      tellGame('net.epoch.end', { epoch, tick: 0 });
      epoch = undefined;
    },
  };
}

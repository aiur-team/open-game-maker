import type { PerSeatMode } from './modes/per-seat.js';

/** What a game may ask its room for. The room decides, and answers every seat. All do nothing outside a room. */
export interface MatchRequests {
  /** Set this seat's room readiness; the room validates membership. */
  setReady(ready: boolean): void;
  /** Ask the room to start; the room validates the primary seat and readiness. */
  requestStart(): void;
  /**
   * Ask the room to close the running match and keep its seats, so the next `requestStart()` can begin a new one.
   *
   * Every seat may call it, as often as it likes: only the primary seat's call counts, and it does nothing outside a
   * running match. It ends the match whose epoch is given, by default the running one. Pass the `gm.net.epoch` you
   * kept from the match that finished when the call can come late: it then never ends the next match.
   */
  requestEnd(epoch?: string): void;
  /**
   * Not a request: tells this seat's match that nothing the local player steers is moving, as between two pieces
   * (`true`), or that it moves again (`false`). The match then catches up only there, and stretches such a gap
   * a little for a seat that is behind, instead of holding in the middle of a move (#3881). A game that never calls it
   * plays as before.
   */
  between(on: boolean): void;
}

export function createMatchRequests(
  perSeat: () => PerSeatMode | undefined,
  send: (type: string, payload: unknown) => void,
  now: () => number,
): MatchRequests {
  return {
    setReady: (ready) => {
      if (perSeat()) send('net.ready', { ready });
    },
    requestStart: () => {
      if (perSeat()) send('net.start.request', {});
    },
    requestEnd: (epoch) => {
      const match = perSeat();
      if (!match?.isStarted || match.currentPrimarySeat !== match.localSeat) return;
      if (epoch === undefined || epoch === match.currentEpoch) {
        send('net.end.request', { epoch: match.currentEpoch });
      }
    },
    between: (on) => perSeat()?.timing.between(on, now()),
  };
}

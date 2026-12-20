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
}

export function createMatchRequests(
  perSeat: () => PerSeatMode | undefined,
  send: (type: string, payload: unknown) => void,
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
  };
}

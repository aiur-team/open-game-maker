import { gameToHostSchema, type Envelope } from '@ogm/contracts/browser';

import type { BridgeForwarding } from './bridge-forwarding';
import type { RoomStoreApi } from './room-store';

/**
 * Keeps whom the game's match waits for in the store, for the app to draw (#3881). Nothing of it goes to the room. A
 * frame that loads again has no wait yet, so a wait its old page left behind is dropped.
 */
export function keepMatchWaiting(forwarding: BridgeForwarding, store: RoomStoreApi): BridgeForwarding {
  return {
    ...forwarding,
    handleGameMessage(envelope: Envelope<string, unknown>) {
      if (envelope.t === 'ready') store.setState({ matchWaiting: undefined });
      if (envelope.t !== 'net.waiting') return forwarding.handleGameMessage(envelope);
      const parsed = gameToHostSchema.safeParse(envelope);
      if (!parsed.success || parsed.data.t !== 'net.waiting') return;
      const { seats } = parsed.data.payload;
      store.setState({ matchWaiting: seats.length > 0 ? seats : undefined });
    },
  };
}

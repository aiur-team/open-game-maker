import type { Envelope } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { attachBridgeForwarding } from './bridge-forwarding';
import { createRoomStore } from './room-store';

const envelope = (seats: number[]): Envelope<string, unknown> => ({
  v: 1,
  id: 'w',
  t: 'net.waiting',
  payload: { seats },
});

it('keeps whom the game waits for in the store, for the app to draw, and sends nothing to the room', () => {
  const store = createRoomStore();
  const client = { send: vi.fn(), subscribe: () => () => undefined };
  const forwarding = attachBridgeForwarding({ bridge: { send: vi.fn() } as never, client, store });
  forwarding.handleGameMessage(envelope([2, 1]));
  expect(store.getState().matchWaiting).toEqual([2, 1]);
  forwarding.handleGameMessage(envelope([99]));
  expect(store.getState().matchWaiting).toEqual([2, 1]);
  forwarding.handleGameMessage(envelope([]));
  expect(store.getState().matchWaiting).toBeUndefined();
  expect(client.send).not.toHaveBeenCalled();
});

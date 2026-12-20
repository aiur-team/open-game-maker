import { gameToHostSchema } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { attachBridgeForwarding } from './bridge-forwarding';
import { createRoomStore } from './room-store';

it('passes a game’s request to end its match on to the room', () => {
  const client = { send: vi.fn(), subscribe: () => () => undefined, subscribeNet: () => () => undefined };
  const forwarding = attachBridgeForwarding({ bridge: { send: vi.fn() }, client, store: createRoomStore() });
  const message = { v: 1 as const, id: 'game-1', t: 'net.end.request', payload: { epoch: 'epoch-1' } };
  expect(gameToHostSchema.safeParse(message).success).toBe(true);

  forwarding.handleGameMessage(message);
  forwarding.handleGameMessage({ ...message, payload: {} });

  expect(client.send.mock.calls).toEqual([[{ t: 'net.end.request', epoch: 'epoch-1' }]]);
});

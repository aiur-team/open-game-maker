import { gameToHostSchema, type NetServerMessage } from '@ogm/contracts';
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

it('passes the timing seats tell each other on in both directions', () => {
  const heard: ((message: NetServerMessage) => void)[] = [];
  const client = {
    send: vi.fn(),
    subscribe: () => () => undefined,
    subscribeNet: (listener: (message: NetServerMessage) => void) => {
      heard.push(listener);
      return () => undefined;
    },
  };
  const bridge = { send: vi.fn() };
  const forwarding = attachBridgeForwarding({ bridge, client, store: createRoomStore() });
  const payload = { epoch: 'epoch-1', seat: 1, delay: 6, lag: 2, needs: [{ seat: 0, ticks: 5 }] };

  forwarding.handleGameMessage({ v: 1, id: 'game-2', t: 'net.timing', payload });
  heard[0]!({ t: 'net.timing', ...payload });

  expect(client.send.mock.calls).toEqual([[{ t: 'net.timing', ...payload }]]);
  expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'net.timing', payload }));
});

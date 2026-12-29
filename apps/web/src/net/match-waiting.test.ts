import type { Envelope } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { keepMatchWaiting } from './match-waiting';
import { createRoomStore } from './room-store';

const envelope = (t: string, payload: unknown = {}): Envelope<string, unknown> => ({ v: 1, id: 'w', t, payload });

it('keeps whom the game waits for in the store, for the app to draw, and passes nothing of it on', () => {
  const store = createRoomStore();
  const inner = { handleGameMessage: vi.fn(), detach: vi.fn() };
  const forwarding = keepMatchWaiting(inner, store);
  forwarding.handleGameMessage(envelope('net.waiting', { seats: [2, 1] }));
  expect(store.getState().matchWaiting).toEqual([2, 1]);
  forwarding.handleGameMessage(envelope('net.waiting', { seats: [99] }));
  expect(store.getState().matchWaiting).toEqual([2, 1]);
  forwarding.handleGameMessage(envelope('net.waiting', { seats: [] }));
  expect(store.getState().matchWaiting).toBeUndefined();
  expect(inner.handleGameMessage).not.toHaveBeenCalled();

  // A frame that loads again starts without the old page's wait; everything else goes on as before.
  forwarding.handleGameMessage(envelope('net.waiting', { seats: [1] }));
  forwarding.handleGameMessage(envelope('ready'));
  expect(store.getState().matchWaiting).toBeUndefined();
  expect(inner.handleGameMessage).toHaveBeenCalledWith(envelope('ready'));
  forwarding.detach();
  expect(inner.detach).toHaveBeenCalled();
});

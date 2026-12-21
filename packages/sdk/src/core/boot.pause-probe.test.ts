import type { Envelope, HostToGame } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { boot } from './boot.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';

const bridge = vi.hoisted(() => ({
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn(),
}));
vi.mock('@ogm/iframe-bridge', () => ({
  openGameBridge: vi.fn((options: { onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.onMessage = options.onMessage;
    return { ready: Promise.resolve(), send: bridge.send, close: vi.fn(), request: vi.fn() };
  }),
}));
let id = 0;
const message = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) =>
  ({ v: 1, id: `host-${++id}`, t, payload }) as Extract<HostToGame, { t: T }>;

it('tells the room at match start that it answers pause probes (#3352)', async () => {
  const pending = boot(createCounterGame().module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  const seat = { seat: 0, userId: 'u0', name: 'Host', team: 0, connected: true, ready: true, forfeited: false };
  bridge.onMessage!(
    message('net.start', {
      epoch: 'epoch',
      mode: 'per-seat',
      startAt: 1000,
      seed: 42,
      primarySeat: 0,
      seats: [{ ...seat, spectator: false }],
    }),
  );
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'net.pause.position', payload: { epoch: 'epoch', tick: runtime.clock.tick } }),
  );
  runtime.dispose();
});

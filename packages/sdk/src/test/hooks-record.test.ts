import type { Envelope, HostToGame } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { boot } from '../core/boot.js';
import { createCounterGame } from './fixtures/counter-game.js';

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

/** The counter game as one that can be played in a room. */
function createRoomGame() {
  const { module } = createCounterGame();
  const { manifest, mount } = module;
  module.manifest = { ...manifest, net: { authority: 'per-seat', maxSeats: 2 } };
  module.mount = async (...args) => {
    const instance = await mount(...args);
    const { snapshot: capture, applySnapshot: restore } = instance.net;
    return { ...instance, net: { ...instance.net, capture, restore, digest: () => [] } };
  };
  return module;
}

it('keeps half a minute of input however many matches one page plays', async () => {
  const pending = boot(createRoomGame(), { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'play', build: 'test', playerIndex: 0 }));
  const runtime = await pending;
  const { frames, inputHistory } = runtime.hooks as unknown as Record<'frames' | 'inputHistory', unknown[]>;
  const seat = { seat: 0, userId: 'u0', name: 'Host', team: 0, connected: true, ready: true, forfeited: false };
  let most = 0;
  // The last match outlasts the first by more than the window. Entries of all matches would leave in that one step.
  for (const [match, seconds] of [40, 60, 90].entries()) {
    bridge.onMessage!(
      message('net.start', {
        epoch: `match-${match}`,
        mode: 'per-seat',
        startAt: 1000,
        seed: 42,
        primarySeat: 0,
        seats: [{ ...seat, spectator: false }],
      }),
    );
    for (let second = 0; second < seconds; second += 1) {
      runtime.hooks.advanceTime(1000);
      most = Math.max(most, frames.length, inputHistory.length);
    }
    expect(runtime.clock.tick).toBe(seconds * 60);
  }
  expect(most).toBeLessThanOrEqual(31 * 60);
  runtime.dispose();
});

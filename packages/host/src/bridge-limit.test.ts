import { BRIDGE_MAX_MSGS_PER_S } from '@ogm/contracts/bridge';
import { afterEach, expect, it, vi } from 'vitest';

import { HostBridge } from './bridge.js';
import { hello, ready } from './bridge.fixture.js';

const origin = 'https://games.example.test';
let bridge: HostBridge | undefined;
afterEach(() => bridge?.close());

/** A game on the far end of the app's own bridge, in the largest room it can ask for. */
async function connectGame() {
  let game!: MessagePort;
  const source = { postMessage: (_hello: string, _origin: string, [port]: MessagePort[]) => (game = port!) };
  const onFatal = vi.fn();
  const moves = vi.fn();
  const iframe = { contentWindow: source } as unknown as HTMLIFrameElement;
  bridge = new HostBridge({ iframe, origin, role: () => 'owner', hello, onFatal });
  bridge.on('net.inputs', moves);
  const greeting = { v: 1, id: 'game-hello', t: 'hello', payload: { protocol: 1 } };
  const event = new MessageEvent('message', { data: JSON.stringify(greeting), origin });
  Object.defineProperty(event, 'source', { value: source });
  window.dispatchEvent(event);
  const start = ready() as { payload: { manifest: object } };
  Object.assign(start.payload.manifest, { maxPlayers: 8, net: { authority: 'per-seat', maxSeats: 8 } });
  game.postMessage(JSON.stringify(start));
  await bridge.whenReady;
  const sendMoves = (count: number) => {
    for (let n = 0; n < count; n += 1) {
      const frames = [{ seq: n, tick: n, axes: [0, 0], buttons: 0 }];
      const payload = { epoch: 'round', seat: 0, firstTick: n, frames };
      game.postMessage(JSON.stringify({ v: 1, id: `m${n}`, t: 'net.inputs', payload }));
    }
  };
  return { sendMoves, moves, onFatal };
}

/* open-games #1528: with four players, one game sent 160 repairs in a second beside its usual 55 messages. */
it('keeps a game that repairs a four-player match', async () => {
  const { sendMoves, moves, onFatal } = await connectGame();
  sendMoves(215);
  await vi.waitFor(() => expect(moves).toHaveBeenCalledTimes(215));
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(onFatal).not.toHaveBeenCalled();
});

it('still removes a game that floods the app, however large a room it declares', async () => {
  const { sendMoves, moves, onFatal } = await connectGame();
  sendMoves(BRIDGE_MAX_MSGS_PER_S * 3);
  await vi.waitFor(
    () => expect(onFatal).toHaveBeenCalledWith(expect.objectContaining({ code: 'bridge-abuse' })),
    5_000,
  );
  const taken = moves.mock.calls.length;
  expect(taken).toBeLessThan(BRIDGE_MAX_MSGS_PER_S * 2);
  sendMoves(50);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(moves).toHaveBeenCalledTimes(taken);
});

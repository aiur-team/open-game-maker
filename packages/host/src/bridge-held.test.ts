import { afterEach, expect, it } from 'vitest';

import { HostBridge } from './bridge.js';
import { hello, ready } from './bridge.fixture.js';

const origin = 'https://games.example.test';
let bridge: HostBridge | undefined;
afterEach(() => bridge?.close());

/** A game on the far end of the app's own bridge, whose `ready` says `flags`. */
async function connectGame(flags: object) {
  let game!: MessagePort;
  const source = { postMessage: (_hello: string, _origin: string, [port]: MessagePort[]) => (game = port!) };
  const iframe = { contentWindow: source } as unknown as HTMLIFrameElement;
  bridge = new HostBridge({ iframe, origin, role: () => 'owner', hello, onFatal: () => {} });
  const greeting = { v: 1, id: 'game-hello', t: 'hello', payload: { protocol: 1 } };
  const event = new MessageEvent('message', { data: JSON.stringify(greeting), origin });
  Object.defineProperty(event, 'source', { value: source });
  window.dispatchEvent(event);
  const start = ready() as { payload: object };
  Object.assign(start.payload, flags);
  const got: { t: string; id: string; payload: unknown }[] = [];
  game.onmessage = ({ data }) => got.push(JSON.parse(data as string));
  game.postMessage(JSON.stringify(start));
  await bridge.whenReady;
  return { game, got };
}
const thing = { hold: 1, prefab: 'goblin', x: 0.5, y: 0.5 };

it('sends nothing of a held thing to a build that does not declare it draws them', async () => {
  const { got } = await connectGame({});
  expect(bridge!.hold(thing)).toBeUndefined();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(got.filter(({ t }) => t === 'editor.hold')).toEqual([]);
});

it('asks a build that draws them, and returns its answer', async () => {
  const { game, got } = await connectGame({ heldDrawing: true });
  const answer = bridge!.hold(thing)!;
  await expect.poll(() => got.find(({ t }) => t === 'editor.hold')).toMatchObject({ payload: thing });
  const { id } = got.find(({ t }) => t === 'editor.hold')!;
  const payload = { drawn: true, position: [1, 0, 2], ok: true };
  game.postMessage(JSON.stringify({ v: 1, id: 'held-1', replyTo: id, t: 'editor.held', payload }));
  await expect(answer).resolves.toEqual(payload);
});

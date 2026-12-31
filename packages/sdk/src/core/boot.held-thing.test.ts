import type { Envelope, HostToGame } from '@ogm/contracts';
import type { GameInstance, HeldThing } from '@ogm/contracts/game';
import { afterEach, expect, it, vi } from 'vitest';

import { createCounterGame } from '../test/fixtures/counter-game.js';
import { boot } from './boot.js';
import { HELD_SILENCE_MS } from './editor-pointing.js';
import type { RuntimeImpl } from './runtime.js';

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
const send = (payload: Extract<HostToGame, { t: 'editor.hold' }>['payload']) =>
  bridge.onMessage!({ v: 1, id: `host-${++id}`, t: 'editor.hold', payload });
const payloads = (type: string) =>
  bridge.send.mock.calls.filter(([{ t }]) => t === type).map(([{ payload }]) => payload);

type Hooks = Pick<GameInstance<unknown, unknown>, 'screenToWorld' | 'validatePlacement' | 'drawHeld'>;
async function start(hooks: Partial<Hooks> = {}) {
  bridge.send.mockReset();
  bridge.onMessage = undefined;
  const { module } = createCounterGame();
  const { mount } = module;
  module.mount = async (...args) => ({ ...(await mount(...args)), ...hooks });
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!({
    v: 1,
    id: 'hello',
    t: 'hello',
    payload: { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 },
  });
  return (await pending) as RuntimeImpl<unknown, unknown>;
}
/* A floor at quarter units, with a wall on the left, where a boss has no place. */
function drawing() {
  const drawn: HeldThing[] = [];
  return {
    drawn,
    screenToWorld: (x: number): [number, number, number] | null => (x < 0.25 ? null : [x * 8 + 0.2, 0, 2.8]),
    validatePlacement: (prefab: string) =>
      prefab === 'boss' ? { ok: false as const, reason: 'no' } : { ok: true as const },
    drawHeld: (thing: HeldThing) => {
      drawn.push(thing);
      return thing.position !== null;
    },
  };
}
const at = { hold: 1, prefab: 'goblin', asset: 'a@1', x: 0.5, y: 0.5 };
afterEach(() => vi.useRealTimers());

it('says it draws held things only when the game has the hook', async () => {
  (await start(drawing())).dispose();
  expect(payloads('ready')).toEqual([expect.objectContaining({ heldDrawing: true })]);
  (await start()).dispose();
  expect(payloads('ready')).toEqual([expect.not.objectContaining({ heldDrawing: true })]);
});

it('draws the thing on the floor, answers for the spot, and takes it away', async () => {
  const game = drawing();
  const runtime = await start(game);
  send(at);
  send({ ...at, prefab: 'boss', check: true, grid: 1 });
  send({ ...at, prefab: 'boss' });
  send({ ...at, x: 0.1 });
  send({ hold: 1, end: 'dropped' });
  send({ hold: 1, end: 'cancelled' });
  expect(payloads('editor.held')).toEqual([
    { drawn: true, position: [4.2, 0, 2.8], ok: true },
    { drawn: true, position: [4, 0, 3], ok: false },
    { drawn: true, position: [4.2, 0, 2.8], ok: true },
    { drawn: false, position: null, ok: false },
  ]);
  expect(game.drawn.map(({ state }) => state)).toEqual(['over', 'refused', 'over', 'refused', 'dropped']);
  expect(game.drawn[0]).toMatchObject({ prefab: 'goblin', asset: 'a@1', screen: { x: 0.5, y: 0.5 } });
  runtime.dispose();
});

it('says which placed thing is being moved, so that the game does not show it twice', async () => {
  const game = drawing();
  const runtime = await start(game);
  send({ ...at, id: 'enemy-1' });
  send({ hold: 1, end: 'dropped' });
  send({ ...at, hold: 2 });
  expect(game.drawn.map((thing) => thing.id)).toEqual(['enemy-1', 'enemy-1', undefined]);
  runtime.dispose();
});

it('takes it away when the editor falls silent, when another one comes, and with the game', async () => {
  const game = drawing();
  const runtime = await start(game);
  vi.useFakeTimers();
  send(at);
  vi.advanceTimersByTime(HELD_SILENCE_MS - 1);
  send(at);
  vi.advanceTimersByTime(HELD_SILENCE_MS - 1);
  expect(game.drawn.map(({ state }) => state)).toEqual(['over', 'over']);
  vi.advanceTimersByTime(1);
  expect(game.drawn.at(-1)!.state).toBe('cancelled');
  game.drawn.length = 0;
  send(at);
  send({ ...at, hold: 2 });
  runtime.dispose();
  expect(game.drawn.map(({ state }) => state)).toEqual(['over', 'cancelled', 'over', 'cancelled']);
});

it('leaves the picture to the editor when the game fails at it', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const runtime = await start({
    ...drawing(),
    drawHeld: () => {
      throw new Error('no model');
    },
  });
  send(at);
  expect(payloads('editor.held')).toEqual([{ drawn: false, position: [4.2, 0, 2.8], ok: true }]);
  runtime.dispose();
});

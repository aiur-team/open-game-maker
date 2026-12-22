import type { Envelope, GameInstance, GameManifest, HostToGame, Vec3 } from '@ogm/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createCounterGame } from '../test/fixtures/counter-game.js';
import { boot } from './boot.js';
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
const send = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) =>
  bridge.onMessage!({ v: 1, id: `host-${++id}`, t, payload });
const payloads = (type: string) =>
  bridge.send.mock.calls.filter(([{ t }]) => t === type).map(([{ payload }]) => payload);

type Hooks = Pick<GameInstance<unknown, unknown>, 'worldToScreen' | 'screenToWorld'>;

async function start(worldToScreen?: Hooks['worldToScreen'], hooks: Hooks = {}, declared?: Partial<GameManifest>) {
  bridge.send.mockReset();
  const { module } = createCounterGame();
  const { mount } = module;
  module.manifest = { ...module.manifest, ...declared };
  module.mount = async (...args) => ({
    ...(await mount(...args)),
    ...hooks,
    ...(worldToScreen ? { worldToScreen } : {}),
  });
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  send('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 });
  const runtime = (await pending) as RuntimeImpl<unknown, unknown>;
  vi.useFakeTimers({ toFake: ['performance'] });
  const frame = (ms = 100) => {
    vi.advanceTimersByTime(ms);
    runtime.render();
  };
  return { runtime, frame };
}
afterEach(() => vi.useRealTimers());

it('says where each tracked thing is, then only which ones moved, left or came back', async () => {
  const places = new Map([
    ['goblin', { x: 0.25, y: 0.5 }],
    ['chest', { x: 0.75, y: 0.5 }],
  ]);
  const { runtime, frame } = await start((name) => places.get(String(name)) ?? null);
  expect(payloads('ready')).toEqual([expect.objectContaining({ screenTracking: true })]);
  frame();
  expect(payloads('editor.screen')).toEqual([]);

  send('editor.track', { ids: ['goblin', 'chest', 'gone'] });
  const all = { things: [{ id: 'goblin', x: 0.25, y: 0.5 }, { id: 'chest', x: 0.75, y: 0.5 }, offscreen('gone')] };
  expect(payloads('editor.screen')).toEqual([all]);
  frame();
  places.set('goblin', { x: 0.250001, y: 0.5 });
  frame();
  expect(payloads('editor.screen')).toHaveLength(1);

  places.set('goblin', { x: 0.3, y: 0.5 });
  frame();
  expect(payloads('editor.screen').at(-1)).toEqual({ things: [{ id: 'goblin', x: 0.3, y: 0.5 }] });
  places.delete('chest');
  frame();
  expect(payloads('editor.screen').at(-1)).toEqual({ things: [offscreen('chest')] });
  places.set('chest', { x: Number.NaN, y: 0 });
  frame();
  expect(payloads('editor.screen')).toHaveLength(3);
  places.set('chest', { x: 0.5, y: 0.5 });
  frame();
  expect(payloads('editor.screen').at(-1)).toEqual({ things: [{ id: 'chest', x: 0.5, y: 0.5 }] });
  runtime.dispose();
});

it('follows only the last list, and nothing once it is empty', async () => {
  let x = 0;
  const locate = vi.fn((name: string) => (name === 'lost' ? null : { x, y: 0 }));
  const { runtime, frame } = await start(locate);
  send('editor.track', { ids: ['goblin'] });
  send('editor.track', { ids: ['chest'] });
  x = 0.5;
  frame();
  expect(payloads('editor.screen').at(-1)).toEqual({ things: [{ id: 'chest', x: 0.5, y: 0 }] });
  expect(payloads('editor.screen')).toHaveLength(3);
  send('editor.track', { ids: [] });
  locate.mockClear();
  x = 0.75;
  frame();
  expect(locate).not.toHaveBeenCalled();
  expect(payloads('editor.screen')).toHaveLength(3);
  runtime.dispose();
});

it('goes on when the game fails to place one of its things', async () => {
  let x = 0.25;
  const { runtime, frame } = await start((name) => {
    if (name === 'dying') throw new Error('no position');
    return { x, y: 0.5 };
  });
  send('editor.track', { ids: ['dying', 'goblin'] });
  expect(payloads('editor.screen')).toEqual([{ things: [offscreen('dying'), { id: 'goblin', x: 0.25, y: 0.5 }] }]);
  x = 0.5;
  expect(() => frame()).not.toThrow();
  expect(payloads('editor.screen').at(-1)).toEqual({ things: [{ id: 'goblin', x: 0.5, y: 0.5 }] });
  runtime.dispose();
});

it('leaves room for the other messages while everything moves', async () => {
  let x = 0;
  const { runtime, frame } = await start(() => ({ x, y: 0 }));
  send('editor.track', { ids: Array.from({ length: 200 }, (_, index) => `goblin-${index}`) });
  bridge.send.mockClear();
  for (let step = 1; step <= 120; step += 1) {
    x = step / 1000;
    frame(1000 / 120);
  }
  const messages = payloads('editor.screen');
  expect(messages.length).toBeGreaterThan(20);
  expect(messages.length).toBeLessThan(40);
  frame();
  expect(payloads('editor.screen').at(-1)).toEqual({ things: expect.arrayContaining([{ id: 'goblin-7', x, y: 0 }]) });
  runtime.dispose();
});

it('does not offer tracking for a game that cannot say where its things are', async () => {
  const { runtime } = await start();
  expect(payloads('ready')).toEqual([expect.not.objectContaining({ screenTracking: true })]);
  runtime.dispose();
});

describe('the grid cell around a projected spot', () => {
  const grid = { size: 2, units: 'm' };
  /** A camera straight above a floor, or in front of a wall, of 10 by 10. */
  const seen = (across: number, down: number) => ({ x: across / 10, y: down / 10 });
  const floor = (at: string | Vec3) => (Array.isArray(at) ? seen(at[0], at[2]) : null);
  const project = async (
    position: Vec3 | null,
    worldToScreen: Hooks['worldToScreen'],
    declared: Partial<GameManifest> = { dimension: '3d', grid },
  ) => {
    const { runtime } = await start(worldToScreen, { screenToWorld: () => position }, declared);
    send('editor.project', { x: 0.5, y: 0.5 });
    runtime.dispose();
    return payloads('editor.projected');
  };

  it('goes with the spot as its four corners on the frame, in order', async () => {
    expect(await project([5, 7, 3], floor)).toEqual([
      { position: [5, 7, 3], outline: [seen(4, 2), seen(6, 2), seen(6, 4), seen(4, 4)] },
    ]);
  });

  it('stands upright in a 2D game', async () => {
    const wall = (at: string | Vec3) => (Array.isArray(at) ? seen(at[0], at[1]) : null);
    expect(await project([5, 3, 7], wall, { dimension: '2d', grid })).toEqual([
      { position: [5, 3, 7], outline: [seen(4, 2), seen(6, 2), seen(6, 4), seen(4, 4)] },
    ]);
  });

  const ids = (at: string | Vec3) => ((at as string).startsWith('goblin') ? seen(1, 1) : null);
  it.each<[string, Hooks['worldToScreen'], Partial<GameManifest>?, Vec3?]>([
    ['whose game takes ids only, and throws', ids],
    ['whose game takes ids only, and answers nothing', () => null],
    ['with a corner behind the camera', (at) => (at[0] === 6 ? null : floor(at))],
    ['with a corner beside the frame', floor, undefined, [9.5, 0, 3]],
    ['in a game without a grid', floor, { dimension: '3d', grid: undefined }],
    ['in a game that cannot say where things are', undefined],
  ])('stays out for a spot %s', async (_which, worldToScreen, declared, position = [5, 0, 3]) => {
    expect(await project(position, worldToScreen, declared)).toEqual([{ position }]);
  });

  it('is not there where the game has no spot', async () => {
    expect(await project(null, floor)).toEqual([{ position: null }]);
  });
});

function offscreen(name: string) {
  return { id: name, offscreen: true };
}

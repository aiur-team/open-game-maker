import type { Envelope, GameInstance, HostToGame, SceneDoc } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { checkSpace } from '../nav/space.js';
import { createCounterGame, type CounterDesign, type CounterSave } from '../test/fixtures/counter-game.js';
import { boot } from './boot.js';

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
const sent = (type: string) =>
  bridge.send.mock.calls.filter(([envelope]) => envelope.t === type).map(([envelope]) => envelope.payload);

type Hooks = Pick<GameInstance<CounterDesign, CounterSave>, 'loadScene' | 'checkScene' | 'rollPool' | 'sceneTrail'>;
async function start(hooks: Hooks) {
  bridge.send.mockReset();
  const { module } = createCounterGame();
  const { mount } = module;
  module.mount = async (...args) => Object.assign(await mount(...args), hooks);
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  send('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 });
  return pending;
}

/** A drawing with one piece a cell, its kind by character. */
const drawn = (...rows: string[]): SceneDoc => ({
  ...{ schemaVersion: 1 as const, game: 'counter', scene: 'drawn', packAdapter: 'models-3d' },
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: Object.fromEntries(
    rows.flatMap((row, y) =>
      [...row].flatMap((kind, x) =>
        kind === ' ' ? [] : [[`p${x}-${y}`, { asset: kind, layer: 'objects', pose: { x, y } }]],
      ),
    ),
  ),
  hd2d: {},
});
const cellsOf = ({ objects }: SceneDoc, kinds: string) =>
  Object.values(objects).flatMap(({ asset, pose: { x, y } }) => (kinds.includes(asset) ? [{ x, y }] : []));
const loadScene = () => undefined;

/* Two games of different kinds say what they refuse with the same part and the same message. */
it('marks the closed corner of a room', async () => {
  const runtime = await start({
    loadScene,
    checkScene(doc) {
      const openings = cellsOf(doc, 'D');
      const { cutOff, loose } = checkSpace({ cells: cellsOf(doc, '#Do'), blocked: cellsOf(doc, 'o'), openings });
      const refused = loose.length ? 'door not connected' : cutOff.length ? 'part of it is closed off' : undefined;
      return { refused, at: refused && [...loose, ...cutOff], openings };
    },
  });
  expect((sent('ready')[0] as { editor: string[] }).editor).toContain('scene.check');
  send('editor.scene.check', { doc: drawn('D#o#', '##oo'), fields: {} });
  send('editor.scene.check', { doc: drawn('D###', '##oo'), fields: {} });
  expect(sent('editor.scene.checked')).toEqual([
    { ok: true, refused: 'part of it is closed off', at: [{ x: 3, y: 0 }], openings: [{ x: 0, y: 0 }] },
    { ok: true, openings: [{ x: 0, y: 0 }] },
  ]);
  runtime.dispose();
});

it('marks the loose end of a race track section', async () => {
  const runtime = await start({
    loadScene,
    checkScene(doc, { laps }) {
      const openings = cellsOf(doc, 'SE');
      const { loose } = checkSpace({ cells: cellsOf(doc, '=SE'), openings });
      return loose.length && laps ? { refused: 'the finish is not on the track', at: loose, openings } : { openings };
    },
  });
  send('editor.scene.check', { doc: drawn('S== E'), fields: { laps: 3 } });
  expect(sent('editor.scene.checked')).toEqual([
    {
      ...{ ok: true, refused: 'the finish is not on the track', at: [{ x: 4, y: 0 }] },
      openings: [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
      ],
    },
  ]);
  runtime.dispose();
});

it('says nothing about a drawing when the check fails, and the game goes on', async () => {
  const told = vi.spyOn(console, 'error').mockImplementation(() => {});
  const checkScene = vi.fn(() => {
    throw new TypeError('no such cell');
  });
  const runtime = await start({ loadScene, checkScene });
  send('editor.scene.check', { doc: drawn('#'), fields: {} });
  expect(sent('editor.scene.checked')).toEqual([{ ok: false }]);
  expect(told).toHaveBeenCalledOnce();
  expect(sent('error')).toEqual([]);
  send('mode.set', { mode: 'play' });
  await vi.waitFor(() => expect(runtime.mode).toBe('play'));
  send('editor.scene.check', { doc: drawn('#'), fields: {} });
  expect(sent('editor.scene.checked').at(-1)).toEqual({ ok: false });
  expect(checkScene, 'nothing is checked in play').toHaveBeenCalledOnce();
  runtime.dispose();
});

it('sends no more cells than the message takes, and only whole ones', async () => {
  const many = Array.from({ length: 80 }, (_, x) => ({ x, y: 0 }));
  const runtime = await start({
    loadScene,
    checkScene: () => ({ refused: 'x'.repeat(300), at: [{ x: 0.5, y: 0 }, ...many], openings: many }),
  });
  send('editor.scene.check', { doc: drawn('#'), fields: {} });
  const [answer] = sent('editor.scene.checked') as [{ refused: string; at: unknown[]; openings: unknown[] }];
  expect([answer.refused.length, answer.at.length, answer.openings.length]).toEqual([200, 64, 16]);
  expect(answer.at[0]).toEqual({ x: 0, y: 0 });
  runtime.dispose();
});

it('has no check in a build without one', async () => {
  const runtime = await start({ loadScene });
  expect((sent('ready')[0] as { editor: string[] }).editor).not.toContain('scene.check');
  runtime.dispose();
});

it('draws from the pool once, and answers without a picture when the game slips', async () => {
  const rollPool = vi.fn((seed: number) => {
    if (seed === 2) throw new Error('no levels');
    return { label: 'Order of levels', scenes: [{ id: 'bridge' }] };
  });
  const runtime = await start({ loadScene, rollPool });
  send('editor.pool', { seed: 1 });
  send('editor.pool', { seed: 2 });
  expect(sent('editor.pooled')).toEqual([{ roll: { label: 'Order of levels', scenes: [{ id: 'bridge' }] } }, {}]);
  runtime.dispose();
});

it('tells the way of the last try, also while it still plays', async () => {
  const points: [number, number][] = [
    [0.5, 1],
    [2, 1.5],
  ];
  const runtime = await start({ loadScene, sceneTrail: () => ({ scene: 'drawn', points }) });
  send('mode:play', {});
  send('editor.trail', {});
  await vi.waitFor(() => expect(sent('editor.trailed')).toEqual([{ trail: { scene: 'drawn', points } }]));
  runtime.dispose();
});

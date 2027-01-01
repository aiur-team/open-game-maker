import type { Envelope, GameInstance, HostToGame, SceneFields, SceneHere } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { boot } from './boot.js';
import { createCounterGame, type CounterDesign, type CounterSave } from '../test/fixtures/counter-game.js';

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

type SceneHooks = Pick<GameInstance<CounterDesign, CounterSave>, 'loadScene' | 'tryScene' | 'sceneHere' | 'liveEdit'>;
async function start(hooks: SceneHooks) {
  bridge.send.mockReset();
  const { module } = createCounterGame();
  if (hooks.liveEdit) module.manifest = { ...module.manifest, capabilities: ['live-edit'] };
  const { mount } = module;
  module.mount = async (...args) => Object.assign(await mount(...args), hooks);
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  send('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 });
  return pending;
}

const doc = {
  ...{ schemaVersion: 1 as const, game: 'counter', scene: 'crypt-hall', packAdapter: 'models-3d' },
  ...{ layers: {}, objects: {}, hd2d: {} },
};
const head = { rev: 4, doc };

it('says which scene hooks the build has', async () => {
  const plain = await start({});
  expect(sent('ready')[0]).not.toHaveProperty('sceneFields');
  plain.dispose();
  const opens = await start({ loadScene: () => undefined });
  expect(sent('ready')[0]).toMatchObject({ sceneLoading: true, sceneFields: true });
  expect(sent('ready')[0]).not.toHaveProperty('sceneTry');
  opens.dispose();
  const tries = await start({ loadScene: () => undefined, tryScene: () => undefined });
  expect(sent('ready')[0]).toMatchObject({ sceneLoading: true, sceneFields: true, sceneTry: true });
  tries.dispose();
});

it("opens a scene with the creator's values and passes on what the game says about it", async () => {
  const seen = vi.fn();
  const runtime = await start({
    loadScene(opened, fields: SceneFields) {
      seen(this, opened, fields);
      if (fields.type === 'start') throw new Error('Start scenes need a stair');
      return fields.type === 'room' ? { refused: 'door not connected' } : undefined;
    },
  });
  send('editor.scene.load', head);
  send('editor.scene.load', { ...head, fields: { type: 'room', floors: [2, 3] } });
  send('editor.scene.load', { ...head, fields: { type: 'start' } });
  expect(seen.mock.calls).toEqual([
    [runtime.instance, head, {}],
    [runtime.instance, head, { type: 'room', floors: [2, 3] }],
    [runtime.instance, head, { type: 'start' }],
  ]);
  expect(sent('editor.scene.loaded')).toEqual([
    { ok: true },
    { ok: true, refused: 'door not connected' },
    { ok: false, reason: 'Error: Start scenes need a stair' },
  ]);
  runtime.dispose();
});

it('starts a run that holds the scene, from edit mode only', async () => {
  const loadScene = vi.fn(() => undefined);
  const tryScene = vi.fn(() => undefined);
  const runtime = await start({ loadScene, tryScene });
  send('editor.scene.load', { ...head, fields: { theme: 'crypt' }, try: true });
  expect(tryScene).toHaveBeenCalledExactlyOnceWith(head, { theme: 'crypt' });
  expect(loadScene).not.toHaveBeenCalled();
  send('mode.set', { mode: 'play' });
  send('editor.scene.load', { ...head, try: true });
  expect(tryScene).toHaveBeenCalledOnce();
  expect(sent('editor.scene.loaded')).toEqual([{ ok: true }, { ok: false, reason: 'Scene loading is unavailable' }]);
  runtime.dispose();
});

const here = { key: 'floor-2/3', doc, ground: { origin: [4, 0, 4], x: [1, 0, 0], y: [0, 0, 1] } } satisfies SceneHere;

/* The room is changed around the player: whatever starts the game again would throw him out of it. */
it('hands over the place the player stands in and shows a change there, and the run goes on', async () => {
  const applyScene = vi.fn();
  const setMode = vi.fn();
  let answer: ReturnType<NonNullable<SceneHooks['sceneHere']>> = here;
  const runtime = await start({ liveEdit: { setMode, applyScene }, sceneHere: () => answer });
  expect((sent('ready')[0] as { editor: string[] }).editor).toContain('scene.here');
  send('editor.scene.here', {});
  send('mode:edit', {});
  send('editor.scene.here', {});
  const before = runtime.instance;
  send('scene.apply', { doc, here: here.key });
  expect(applyScene.mock.calls).toEqual([[doc, here.key]]);
  expect(runtime.instance).toBe(before);
  expect(setMode.mock.calls).toEqual([['edit']]);
  /* The creator reads why a change is not taken, also from a game that finds out later. */
  const door = new Error('The door has to stay free');
  applyScene.mockImplementationOnce(() => {
    throw door;
  });
  send('scene.apply', { doc, here: here.key });
  applyScene.mockRejectedValueOnce(door);
  send('scene.apply', { doc, here: here.key });
  const no = { ok: false, error: door.message };
  await vi.waitFor(() => expect(sent('scene.applied')).toEqual([{ ok: true }, no, no]));
  answer = { refused: 'The boss is here' };
  send('editor.scene.here', {});
  answer = { ...here, key: '' };
  send('editor.scene.here', {});
  answer = undefined;
  send('editor.scene.here', {});
  expect(sent('editor.scene.standing')).toEqual([
    { ok: false, reason: 'This place cannot be changed now' },
    { ok: true, here },
    { ok: false, reason: 'The boss is here' },
    { ok: false, reason: expect.any(String) },
    { ok: true },
  ]);
  runtime.dispose();
});

it('does not offer it in a game without the hook', async () => {
  const runtime = await start({ liveEdit: { setMode() {}, applyScene() {} } });
  expect((sent('ready')[0] as { editor: string[] }).editor).not.toContain('scene.here');
  send('mode:edit', {});
  send('editor.scene.here', {});
  expect(sent('editor.scene.standing')).toEqual([{ ok: false, reason: 'This place cannot be changed now' }]);
  runtime.dispose();
});

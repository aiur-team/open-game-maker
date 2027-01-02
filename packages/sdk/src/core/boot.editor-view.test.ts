import type { Envelope, HostToGame } from '@ogm/contracts';
import type { EditorView, GameInstance } from '@ogm/contracts/game';
import { expect, it, vi } from 'vitest';

import { createCounterGame } from '../test/fixtures/counter-game.js';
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
const answers = (type: string) =>
  bridge.send.mock.calls.filter(([{ t }]) => t === type).map(([{ payload }]) => payload);

const home: EditorView = { pan: [0, 0], zoom: 1 };
const moved: EditorView = { pan: [0.4, -0.7], zoom: 2.5 };
const show = ({ pan, zoom }: EditorView) => send('editor.camera', { pan: [...pan], zoom });
const enterRoom = () => send('net.players', { players: [{ playerIndex: 0, name: 'A', connected: true }], local: 0 });

type Hooks = Partial<GameInstance<never, never>>;
async function start(hooks: Hooks, manifest: object = {}) {
  bridge.send.mockReset();
  bridge.onMessage = undefined;
  const { module } = createCounterGame();
  const { mount } = module;
  module.manifest = { ...module.manifest, ...manifest };
  module.mount = async (...args) => ({ ...(await mount(...args)), ...hooks }) as never;
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  send('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 });
  return pending;
}

it('names the camera only for a game that can move its view', async () => {
  const names = async (hooks: Hooks) => {
    (await start(hooks)).dispose();
    return (answers('ready') as { editor: string[] }[])[0]!.editor;
  };
  expect(await names({ setView: vi.fn() })).toContain('camera');
  expect(await names({ setCamera: vi.fn() })).not.toContain('camera');
});

it('passes each whole view on while the game is edited, and leaves the camera mode alone', async () => {
  const setView = vi.fn();
  const setCamera = vi.fn();
  const runtime = await start({ setView, setCamera });
  show(moved);
  show(home);
  expect(setView.mock.calls).toEqual([[moved], [home]]);
  expect(setCamera).not.toHaveBeenCalled();
  runtime.dispose();
});

it('gives the game its own view before play starts, though the host never asks', async () => {
  const modes: string[] = [];
  const setView = vi.fn(() => void modes.push(runtime.mode));
  const runtime = await start({ setView });
  show(moved);
  send('mode.set', { mode: 'play' });
  expect(setView.mock.calls).toEqual([[moved], [home]]);
  expect(modes).toEqual(['edit', 'edit']);
  show(moved);
  expect(setView).toHaveBeenCalledTimes(2);

  send('mode.set', { mode: 'edit' });
  send('mode.set', { mode: 'play' });
  expect(setView).toHaveBeenCalledTimes(2);
  runtime.dispose();
});

it('brings home a view that arrives while live edit is still on its way to play', async () => {
  const setView = vi.fn();
  let ready = () => {};
  const setMode = (mode: string) => (mode === 'play' ? new Promise<void>((done) => (ready = done)) : undefined);
  const liveEdit = { setMode, applyScene: () => {} };
  const runtime = await start({ setView, liveEdit }, { capabilities: ['live-edit'] });
  send('mode:edit', {});
  send('mode:play', {});
  show(moved);
  ready();
  await vi.waitFor(() => expect(runtime.mode).toBe('play'));
  expect(setView.mock.calls).toEqual([[moved], [home]]);
  runtime.dispose();
});

it('gives the view back for a fight in the arena, and takes it again after', async () => {
  const setView = vi.fn();
  const runtime = await start(
    { setView, editorArena: () => {} },
    { editorCategories: [{ id: 'arena', label: 'Arena', icon: 'x', canvas: 'arena', subcategories: [] }] },
  );
  const arena = (phase: 'edit' | 'play' | 'reset') => send('editor.arena', { phase, layout: [] });
  arena('edit');
  show(moved);
  arena('play');
  show(moved);
  expect(setView.mock.calls).toEqual([[moved], [home]]);
  arena('reset');
  show(moved);
  expect(setView).toHaveBeenLastCalledWith(moved);
  runtime.dispose();
});

it('gives the view back when a room attaches, where a watcher still chooses follow or free', async () => {
  const setView = vi.fn();
  const setCamera = vi.fn();
  const runtime = await start({ setView, setCamera });
  show(moved);
  enterRoom();
  enterRoom();
  show(moved);
  expect(setView.mock.calls).toEqual([[moved], [home]]);
  send('editor.camera', { mode: 'free' });
  send('editor.camera', { mode: 'follow', target: 'player_1' });
  expect(setCamera.mock.calls).toEqual([
    ['free', undefined],
    ['follow', 'player_1'],
  ]);
  runtime.dispose();
});

it('starts play, and brings the view home, after the game failed at one', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const setView = vi.fn(({ zoom }: EditorView) => {
    if (zoom !== 1) throw new Error('no camera');
  });
  const runtime = await start({ setView });
  show(moved);
  send('mode.set', { mode: 'play' });
  expect(setView).toHaveBeenLastCalledWith(home);
  expect(runtime.mode).toBe('play');
  expect(answers('error')).toEqual([]);
  expect(error).toHaveBeenCalledOnce();
  error.mockRestore();
  runtime.dispose();
});

it('tells a host that moves the view of a game without one', async () => {
  const setCamera = vi.fn();
  const runtime = await start({ setCamera });
  show(moved);
  expect(answers('error')).toEqual([expect.objectContaining({ code: 'unsupported' })]);
  expect(setCamera).not.toHaveBeenCalled();
  runtime.dispose();
});

import { expect, it, vi } from 'vitest';
import type { DesignDoc, GameManifest, SceneHead } from '@ogm/contracts/browser';
import type { GameFrameOptions } from '@gm/host';

import { mountGameFrame } from './frame';

const doc: DesignDoc = { schemaVersion: 1, globals: {}, entities: {} };

function mount(capabilities: string[]) {
  const finishes: Array<(error?: Error) => void> = [];
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn(() => vi.fn()),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
    changeLiveMode: vi.fn(
      () => new Promise<void>((resolve, reject) => finishes.push((error) => (error ? reject(error) : resolve()))),
    ),
    loadScene: vi.fn(async () => undefined),
  };
  let options!: GameFrameOptions;
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 1, doc },
    create: (value) => {
      options = value;
      return frame;
    },
  });
  const manifest = { id: 'game', inputs: { actions: {} }, capabilities } as unknown as GameManifest;
  const ready = () => options.onReady?.(manifest, [], false, false, true);
  return { controller, frame, finishes, ready, options };
}

it('holds a live-edit game in the same frame and coalesces rapid toggles', async () => {
  const { controller, frame, finishes, ready } = mount(['live-edit']);
  void controller.switchLiveMode!('edit');
  expect(frame.changeLiveMode).not.toHaveBeenCalled();
  ready();
  await vi.waitFor(() => expect(frame.changeLiveMode.mock.calls).toEqual([['edit']]));
  void controller.switchLiveMode!('play');
  void controller.switchLiveMode!('edit');
  const last = controller.switchLiveMode!('play');
  finishes[0]!();
  await vi.waitFor(() => expect(frame.changeLiveMode.mock.calls).toEqual([['edit'], ['play']]));
  finishes[1]!();
  await last;
  expect(frame.changeLiveMode).toHaveBeenCalledTimes(2);
  expect(frame.send).not.toHaveBeenCalledWith('lifecycle.pause', expect.anything());
  expect(frame.dispose).not.toHaveBeenCalled();
  controller.dispose();
});

it('leaves games without live edit on the existing mode path', async () => {
  const { controller, frame, ready } = mount([]);
  ready();
  await controller.switchLiveMode!('edit');
  expect(frame.changeLiveMode).not.toHaveBeenCalled();
  controller.dispose();
});

const saved = (scene: string): SceneHead => ({
  rev: 1,
  doc: { schemaVersion: 1, game: 'game', scene, packAdapter: 'models-3d', layers: {}, objects: {}, hd2d: {} },
});

/** A game that has just started in the editor, and has not said yet that it is in Edit. */
async function enteringEdit() {
  const game = mount(['live-edit']);
  game.controller.setMode('edit');
  void game.controller.switchLiveMode!('edit');
  game.ready();
  await vi.waitFor(() => expect(game.finishes).toHaveLength(1));
  return game;
}

it('opens a scene once the game is in Edit, unless the creator has left it by then', async () => {
  const { controller, frame, finishes } = await enteringEdit();
  const leaving = new AbortController();
  const left = controller.loadScene!(saved('crypt'), leaving.signal);
  const open = controller.loadScene!(saved('hall'), new AbortController().signal);
  leaving.abort();
  await Promise.resolve();
  expect(frame.loadScene).not.toHaveBeenCalled();
  finishes[0]!();
  await expect(left).rejects.toThrow('Scene loading unavailable');
  await open;
  expect(frame.loadScene).toHaveBeenCalledExactlyOnceWith(saved('hall'));
  controller.dispose();
});

it('stops waiting when the game breaks on its way to Edit, or is gone', async () => {
  const broken = await enteringEdit();
  const opening = broken.controller.loadScene!(saved('crypt'));
  /* What the host reports of a game that has not answered for ten seconds. */
  broken.options.onError!({ code: 'live_edit_unconfirmed', message: 'The running game could not confirm a live edit' });
  broken.finishes[0]!(new Error('timeout'));
  await expect(opening).rejects.toThrow('Scene loading unavailable');
  expect(broken.controller.state().bridgeState).toBe('error');

  const gone = await enteringEdit();
  const late = gone.controller.loadScene!(saved('crypt'));
  gone.controller.dispose();
  gone.finishes[0]!();
  await expect(late).rejects.toThrow('Scene loading unavailable');
  for (const { frame } of [broken, gone]) expect(frame.loadScene).not.toHaveBeenCalled();
  broken.controller.dispose();
});

it('asks a game that refuses Edit all the same, and passes on what it says', async () => {
  const { controller, frame, finishes } = await enteringEdit();
  frame.loadScene.mockRejectedValueOnce(new Error('Scene loading is unavailable'));
  const opening = controller.loadScene!(saved('crypt'));
  finishes[0]!(new Error('live edit is unavailable'));
  await expect(opening).rejects.toThrow('Scene loading is unavailable');
  controller.dispose();
});

import { expect, it, vi } from 'vitest';
import type { DesignDoc, GameManifest } from '@ogm/contracts/browser';
import type { GameFrameOptions } from '@gm/host';

import { mountGameFrame } from './frame';

const doc: DesignDoc = { schemaVersion: 1, globals: {}, entities: {} };

function mount(capabilities: string[]) {
  const finishes: Array<() => void> = [];
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn(() => vi.fn()),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
    changeLiveMode: vi.fn(() => new Promise<void>((resolve) => finishes.push(resolve))),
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
  const ready = () =>
    options.onReady?.({ id: 'game', inputs: { actions: {} }, capabilities } as unknown as GameManifest, []);
  return { controller, frame, finishes, ready };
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

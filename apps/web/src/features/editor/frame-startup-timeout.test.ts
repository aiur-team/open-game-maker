import { afterEach, expect, it, vi } from 'vitest';
import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest, SaveData } from '@ogm/contracts/browser';

import { mountGameFrame } from './frame';

afterEach(() => vi.useRealTimers());

it('closes a timed-out synchronous restore and never confirms its late result', async () => {
  vi.useFakeTimers();
  let options: GameFrameOptions | undefined;
  let finish!: (value: SaveData<unknown>) => void;
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn(() => vi.fn()),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    restoreSave: vi.fn(() => new Promise<SaveData<unknown>>((resolve) => (finish = resolve))),
    dispose: vi.fn(),
  };
  const confirm = vi.fn();
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 1, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return frame;
    },
    startupRestore: async () => ({ saveSchemaVersion: 1, data: {} }),
    onStartupRestoreSuccess: confirm,
  });
  options!.onReady!({ id: 'game', title: 'Game', inputs: { actions: {} }, saves: true } as GameManifest, [], true);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(controller.state()).toMatchObject({ bridgeState: 'error', startupSaveError: true });
  expect(frame.dispose).toHaveBeenCalled();
  finish({ saveSchemaVersion: 1, data: {} });
  await vi.advanceTimersByTimeAsync(0);
  expect(confirm).not.toHaveBeenCalled();
  controller.dispose();
});

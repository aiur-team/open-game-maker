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

/** A game whose save the app fetches in `fetchMs` and which answers `save.restore` after `answerMs`. */
function slowStart(fetchMs: number, answerMs: number) {
  let options!: GameFrameOptions;
  const save = { saveSchemaVersion: 1, data: { level: 3 } } as SaveData<unknown>;
  const onStartupRestoreError = vi.fn();
  const restoreSave = vi.fn(
    (given: SaveData<unknown>) =>
      new Promise<SaveData<unknown>>((resolve) => setTimeout(() => resolve(given), answerMs)),
  );
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 1, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return {
        bridge: { dropped: 0 },
        on: vi.fn(() => vi.fn()),
        setMode: vi.fn(),
        setSettings: vi.fn(),
        send: vi.fn(),
        restoreSave: restoreSave as never,
        dispose: vi.fn(),
      };
    },
    startupRestore: () => new Promise((resolve) => setTimeout(() => resolve(save), fetchMs)),
    onStartupRestoreError,
  });
  options.onReady!({ id: 'game', title: 'Game', inputs: { actions: {} }, saves: true } as GameManifest, [], true);
  return { controller, restoreSave, onStartupRestoreError };
}

it("does not count the app's own save calls against the game's 10 seconds (#4784)", async () => {
  vi.useFakeTimers();
  const { controller, restoreSave, onStartupRestoreError } = slowStart(30_000, 9_000);
  await vi.advanceTimersByTimeAsync(39_000);
  expect(restoreSave).toHaveBeenCalledOnce();
  expect(onStartupRestoreError).not.toHaveBeenCalled();
  expect(controller.state().bridgeState).toBe('ready');
  expect(controller.state().startupSaveError).toBeUndefined();
  controller.dispose();
});

it('gives a game that never answers 10 seconds from the save it was sent (#4784)', async () => {
  vi.useFakeTimers();
  const { controller } = slowStart(30_000, 1e9);
  await vi.advanceTimersByTimeAsync(39_999);
  expect(controller.state().bridgeState).toBe('connecting');
  await vi.advanceTimersByTimeAsync(1);
  expect(controller.state()).toMatchObject({ errorCode: 'save_restore_timeout', startupSaveError: true });
  controller.dispose();
});

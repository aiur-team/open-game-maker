import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest, SaveData } from '@ogm/contracts/browser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { mountGameFrame } from './frame';

const manifest = { id: 'game', inputs: { actions: {} }, saves: true, asyncSaves: true } as unknown as GameManifest;
const save = (n: number) => ({ saveSchemaVersion: 1, data: { n } }) as SaveData<unknown>;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// A slow line can take longer to fetch the player's save than the 55 s restore deadline. The game then starts without
// it, and its autosave must not land on top of the real save.
it('drops the autosaves of a game that started without its save after the restore deadline', async () => {
  let options!: GameFrameOptions;
  const listeners = new Map<string, Array<(payload: unknown) => void>>();
  const restoreSave = vi.fn(async (given: unknown) => given);
  const onStartupRestoreError = vi.fn();
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    onRoomMessage: vi.fn(),
    startupRestore: () => new Promise((resolve) => setTimeout(() => resolve(save(1)), 70_000)),
    onStartupRestoreError,
    create: (given) => {
      options = given;
      return {
        bridge: { dropped: 0 },
        on: ((type: string, callback: (payload: unknown) => void) => {
          listeners.set(type, [...(listeners.get(type) ?? []), callback]);
          return () =>
            listeners.set(
              type,
              listeners.get(type)!.filter((other) => other !== callback),
            );
        }) as never,
        setMode: vi.fn(),
        setSettings: vi.fn(),
        restoreSave: restoreSave as never,
        send: vi.fn(),
        dispose: vi.fn(),
      };
    },
  });
  const write = (payload: SaveData<unknown>) => listeners.get('save.write')?.forEach((listen) => listen(payload));
  options.onReady?.(manifest, [], true);
  await vi.advanceTimersByTimeAsync(30_000);
  write(save(2)); // before the deadline the game saves its fresh start
  await vi.advanceTimersByTimeAsync(25_000);
  expect(onStartupRestoreError).toHaveBeenCalledWith(new Error('save restore timed out'));
  expect(controller.state()).toMatchObject({ bridgeState: 'ready', startupSaveError: true });
  // The save platform subscribes once the game is ready; the save arrives at 70 s, the game autosaves at 75 s.
  const persisted = vi.fn();
  controller.onSaveWrite(persisted);
  await vi.advanceTimersByTimeAsync(20_000);
  write(save(3));
  expect(persisted).not.toHaveBeenCalled();
  expect(restoreSave).not.toHaveBeenCalled();
});

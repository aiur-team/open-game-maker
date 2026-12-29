import { vi } from 'vitest';

import type { SaveData } from '@ogm/contracts/browser';

import type { GameFrameController } from '../../features/editor/frame';
import type { GameEventKind } from '../../features/editor/hud/achievements';

/** A game frame whose callbacks the HUD tests can fire. */
type FrameSave = SaveData<unknown> & { reason?: string };

export function frameHarness() {
  let saveWrite: ((payload: FrameSave) => void) | undefined;
  let observeSaveWrite: ((payload: FrameSave) => void) | undefined;
  /* Every subscriber hears an event, as the real frame does. */
  const events = new Set<(kind: GameEventKind, payload: unknown) => void>();
  let saveLoadError: ((message: string) => void) | undefined;
  const frame = {
    onEvent: vi.fn((callback: (kind: GameEventKind, payload: unknown) => void) => {
      events.add(callback);
      return () => events.delete(callback);
    }),
    onSaveLoadError: vi.fn((callback) => {
      saveLoadError = callback;
      return vi.fn();
    }),
    onSaveWrite: vi.fn((callback) => {
      saveWrite = callback;
      return vi.fn();
    }),
    observeSaveWrite: vi.fn((callback) => {
      observeSaveWrite = callback;
      return vi.fn();
    }),
    state: vi.fn(() => ({ bridgeState: 'ready', dropped: 0 })),
    pause: vi.fn(),
    restoreSave: vi.fn(async (save) => save),
    confirmSaveRecovery: vi.fn(),
    captureSave: vi.fn(async () => ({ saveSchemaVersion: 1, data: { checkpoint: 'captured' } })),
    resume: vi.fn(),
    setSettings: vi.fn(),
  } as unknown as GameFrameController;
  return {
    event: (kind: GameEventKind, payload: unknown) => events.forEach((callback) => callback(kind, payload)),
    frame,
    saveLoadError: (message: string) => saveLoadError?.(message),
    saveWrite: (payload: FrameSave) => {
      observeSaveWrite?.(payload);
      saveWrite?.(payload);
    },
  };
}

export const saveContext = { branch: 'main', buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ' };

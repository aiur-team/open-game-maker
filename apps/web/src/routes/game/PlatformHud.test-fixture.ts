import { fireEvent, screen } from '@testing-library/react';
import { vi } from 'vitest';

import type { GameFrameController } from '../../features/editor/frame';

export function frameHarness() {
  let saveWrite: ((payload: { saveSchemaVersion: number; data: unknown; reason?: string }) => void) | undefined;
  let event: ((kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown) => void) | undefined;
  let saveLoadError: ((message: string) => void) | undefined;
  const frame = {
    onEvent: vi.fn((callback) => {
      event = callback;
      return vi.fn();
    }),
    onSaveLoadError: vi.fn((callback) => {
      saveLoadError = callback;
      return vi.fn();
    }),
    onSaveWrite: vi.fn((callback) => {
      saveWrite = callback;
      return vi.fn();
    }),
    pause: vi.fn(),
    restoreSave: vi.fn(async (save) => save),
    disableSaving: vi.fn(),
    confirmSaveRecovery: vi.fn(),
    resume: vi.fn(),
    setSettings: vi.fn(),
  } as unknown as GameFrameController;
  return {
    event: (kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown) => event?.(kind, payload),
    frame,
    saveLoadError: (message: string) => saveLoadError?.(message),
    saveWrite: (payload: { saveSchemaVersion: number; data: unknown; reason?: string }) => saveWrite?.(payload),
  };
}

export const saveContext = { branch: 'main', buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ' };

/** Saves and credits live in More, not on the pause panel itself. */
export async function openSettingsSection(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(await screen.findByText(name));
}

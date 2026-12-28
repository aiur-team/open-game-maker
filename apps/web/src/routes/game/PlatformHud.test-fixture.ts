import { fireEvent, screen } from '@testing-library/react';
import { vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';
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
    state: vi.fn(() => ({ bridgeState: 'ready', dropped: 0 })),
  } as unknown as GameFrameController;
  return {
    event: (kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown) => event?.(kind, payload),
    frame,
    saveLoadError: (message: string) => saveLoadError?.(message),
    saveWrite: (payload: { saveSchemaVersion: number; data: unknown; reason?: string }) => saveWrite?.(payload),
  };
}

export const saveContext = { branch: 'main', buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ' };

export const controlsManifest: GameManifest = {
  id: 'game',
  sdk: '^1',
  title: 'Test game',
  view: 'topdown',
  presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
  dimension: '2d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: [],
  gizmos: {},
  overrides: { aliases: {}, retired: [] },
  saves: false,
  inputs: {
    actions: { move: 'stick', attack: 'button', potion: 'button', talk: 'button' },
    controls: {
      gameplay: {
        layout: 'dpad',
        stick: 'move',
        buttons: [
          { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
          { action: 'potion', icon: 'heart', label: 'Drink potion', behavior: 'tap' },
        ],
      },
      nearby: {
        layout: 'tap',
        buttons: [
          { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
          { action: 'talk', icon: 'use', label: 'Talk', behavior: 'tap' },
        ],
      },
    },
  },
  controlBindings: { KeyW: 'move.up', Space: 'attack', KeyP: 'potion', KeyE: 'talk' },
};

/** Saves and credits live in More, not on the pause panel itself. */
export async function openSettingsSection(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(await screen.findByText(name));
}

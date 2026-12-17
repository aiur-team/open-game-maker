import type { GameInstance, SaveData, SaveRevision } from '@ogm/contracts/browser';

import { SaveMachineController } from './machine-controller.js';

export type SaveState =
  'idle' | 'pending_local' | 'saved_local' | 'saved_cloud' | 'conflict' | 'queued' | 'read_only' | 'quota' | 'invalid';
export type SaveWriteReason = SaveRevision['reason'];
export type SaveWrite<S> = SaveData<S> & { reason: SaveWriteReason };
export type SaveGameInstance<S> = Pick<GameInstance<unknown, S>, 'serialize' | 'serializeAsync' | 'canSaveNow'>;
export type SaveDelivery = void | Promise<boolean>;

export interface SaveMachine<S> {
  markDirty(): void;
  pause(): void;
  checkpoint(): void;
  hidden(): void;
  suspend(acknowledge: () => void): void;
  interval(): void;
  rememberSafe(save: SaveData<S>): void;
  restoring(): void;
  restored(save: SaveData<S>): void;
  restoreFailed(): void;
  migrated(save: SaveData<S>): void;
  savedCloud(): void;
  conflict(): void;
  queued(): void;
  readOnly(): void;
  state(): SaveState;
  dispose(): void;
}

export interface SaveMachineOptions<S> {
  instance: SaveGameInstance<S>;
  send: (type: 'save.write', payload: SaveWrite<S>) => SaveDelivery;
  onState?: (state: SaveState) => void;
  onSaveWritten?: (save: SaveData<S>) => void;
  intervalMs?: number;
  isSuspended?: () => boolean;
  visibilityDocument?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
  captureThumbnail?: () => string | undefined;
  onError?: (error: unknown) => void;
}

export function createSaveMachine<S>(options: SaveMachineOptions<S>): SaveMachine<S> {
  const machine = new SaveMachineController(options);
  return {
    markDirty: () => machine.markDirty(),
    pause: () => machine.pause(),
    checkpoint: () => machine.checkpoint(),
    hidden: () => machine.hidden(),
    suspend: (acknowledge) => machine.suspend(acknowledge),
    interval: () => machine.interval(),
    rememberSafe: (save) => machine.rememberSafe(save),
    restoring: () => machine.restoring(),
    restored: (save) => machine.restored(save),
    restoreFailed: () => machine.restoreFailed(),
    migrated: (save) => machine.migrated(save),
    savedCloud: () => machine.savedCloud(),
    conflict: () => machine.conflict(),
    queued: () => machine.queued(),
    readOnly: () => machine.readOnly(),
    state: () => machine.state(),
    dispose: () => machine.dispose(),
  };
}

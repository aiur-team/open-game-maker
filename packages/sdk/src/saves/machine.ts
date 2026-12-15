import type { GameInstance, SaveData, SaveRevision } from '@ogm/contracts';

export type SaveState = 'idle' | 'pending_local' | 'saved_local' | 'saved_cloud' | 'conflict' | 'queued' | 'read_only';
export type SaveWriteReason = SaveRevision['reason'];
export type SaveWrite<S> = SaveData<S> & { reason: SaveWriteReason };
export type SaveGameInstance<S> = Pick<GameInstance<unknown, S>, 'serialize' | 'canSaveNow'>;

export interface SaveMachine<S> {
  markDirty(): void;
  pause(): void;
  checkpoint(): void;
  hidden(): void;
  suspend(acknowledge: () => void): void;
  interval(): void;
  rememberSafe(save: SaveData<S>): void;
  restored(save: SaveData<S>): void;
  migrated(save: SaveData<S>): void;
  savedCloud(): void;
  conflict(): void;
  queued(): void;
  readOnly(): void;
  state(): SaveState;
  dispose(): void;
}

export function createSaveMachine<S>(options: {
  instance: SaveGameInstance<S>;
  send: (type: 'save.write', payload: SaveWrite<S>) => void;
  onState?: (state: SaveState) => void;
  onSaveWritten?: (save: SaveData<S>) => void;
  intervalMs?: number;
  isSuspended?: () => boolean;
  visibilityDocument?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
  captureThumbnail?: () => string | undefined;
}): SaveMachine<S> {
  let currentState: SaveState = 'idle';
  let dirty = false;
  let disposed = false;
  let lastSafe = options.instance.canSaveNow?.() === false ? undefined : structuredClone(options.instance.serialize());

  const rememberSafe = (save: SaveData<S>) => {
    lastSafe = structuredClone(save);
  };
  const transition = (state: SaveState) => {
    currentState = state;
    options.onState?.(state);
  };
  const write = (
    reason: SaveWriteReason,
    { supplied, suspend = false }: { supplied?: SaveData<S>; suspend?: boolean } = {},
  ) => {
    if (disposed || options.isSuspended?.() || (!suspend && !dirty && supplied === undefined)) return;
    let save = supplied;
    let serialized = false;
    if (save === undefined) {
      if (options.instance.canSaveNow?.() === false) {
        if (lastSafe === undefined) return;
        save = lastSafe;
      } else {
        save = options.instance.serialize();
        serialized = true;
        const thumbnail = suspend ? undefined : options.captureThumbnail?.();
        if (thumbnail) {
          const pictured = { ...save, thumbnail };
          // Leave room for the bridge envelope and do not make a previously valid large save too big.
          if (new TextEncoder().encode(JSON.stringify(pictured)).byteLength < 200_000) save = pictured;
        }
        rememberSafe(save);
      }
    } else {
      rememberSafe(save);
    }
    transition('pending_local');
    const payload = { ...structuredClone(save), reason };
    // Portable slots omit thumbnails. Keep them from blocking suspend writes at the bridge.
    if (suspend) delete payload.thumbnail;
    options.send('save.write', payload);
    dirty = false;
    transition('saved_local');
    if (serialized) {
      try {
        options.onSaveWritten?.(save);
      } catch (error) {
        console.warn('The game could not acknowledge its written save', error);
      }
    }
  };

  const intervalId = setInterval(() => write('interval'), options.intervalMs ?? 30_000);
  const visibilityDocument = options.visibilityDocument ?? (typeof document === 'undefined' ? undefined : document);
  const onVisibility = () => {
    if (visibilityDocument?.visibilityState === 'hidden') write('hidden');
  };
  visibilityDocument?.addEventListener('visibilitychange', onVisibility);

  return {
    markDirty: () => {
      if (!options.isSuspended?.()) dirty = true;
    },
    pause: () => write('pause'),
    checkpoint: () => write('checkpoint'),
    hidden: () => write('hidden'),
    suspend: (acknowledge) => {
      if (disposed) return;
      write('hidden', { suspend: true });
      acknowledge();
    },
    interval: () => write('interval'),
    rememberSafe,
    restored: (save) => {
      if (options.isSuspended?.()) return;
      rememberSafe(save);
      dirty = false;
    },
    migrated: (save) => write('migration', { supplied: save }),
    savedCloud: () => transition('saved_cloud'),
    conflict: () => transition('conflict'),
    queued: () => transition('queued'),
    readOnly: () => transition('read_only'),
    state: () => currentState,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearInterval(intervalId);
      visibilityDocument?.removeEventListener('visibilitychange', onVisibility);
    },
  };
}

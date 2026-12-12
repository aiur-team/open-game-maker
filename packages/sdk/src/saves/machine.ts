import { isSaveBytes, type GameInstance, type SaveData, type SaveRevision } from '@ogm/contracts/browser';

export type SaveState =
  'idle' | 'pending_local' | 'saved_local' | 'saved_cloud' | 'conflict' | 'queued' | 'read_only' | 'quota' | 'invalid';
export type SaveWriteReason = SaveRevision['reason'];
export type SaveWrite<S> = SaveData<S> & { reason: SaveWriteReason };
export type SaveGameInstance<S> = Pick<GameInstance<unknown, S>, 'serialize' | 'serializeAsync' | 'canSaveNow'>;

export interface SaveMachine<S> {
  markDirty(): void;
  pause(): void;
  checkpoint(): void;
  hidden(): void;
  interval(): void;
  restoring(): void;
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
  visibilityDocument?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
  captureThumbnail?: () => string | undefined;
  onError?: (error: unknown) => void;
}): SaveMachine<S> {
  let currentState: SaveState = 'idle';
  let dirty = false;
  let disposed = false;
  let dirtyVersion = 0;
  let captureId = 0;
  let inFlight = false;
  let restoring = false;
  let pendingReason: SaveWriteReason | undefined;
  let pendingSave: SaveData<S> | undefined;
  let pendingSaveVersion = 0;
  let afterMigration: SaveWriteReason | undefined;
  let failedMigration: SaveData<S> | undefined;
  let lastSafe = structuredClone(options.instance.serialize());

  const transition = (state: SaveState) => {
    currentState = state;
    options.onState?.(state);
  };
  const notifySaveWritten = (save: SaveData<S>) => {
    try {
      options.onSaveWritten?.(save);
    } catch (error) {
      console.warn('The game could not acknowledge its written save', error);
    }
  };
  const write = (reason: SaveWriteReason, supplied?: SaveData<S>) => {
    if (disposed || restoring || (!dirty && supplied === undefined)) return;
    if (!inFlight && failedMigration && supplied === undefined) {
      const retry = failedMigration;
      const wasDirty = dirty;
      failedMigration = undefined;
      try {
        write('migration', retry);
      } catch (error) {
        failedMigration = retry;
        throw error;
      }
      dirty = wasDirty;
    }
    if (inFlight) {
      if (supplied !== undefined) {
        pendingSave = structuredClone(supplied);
        pendingSaveVersion = dirtyVersion;
        afterMigration = undefined;
        pendingReason = reason;
      } else if (pendingSave) afterMigration = reason;
      else pendingReason = reason;
      return;
    }
    if (supplied === undefined && options.instance.serializeAsync && options.instance.canSaveNow?.() !== false) {
      const startedAt = dirtyVersion;
      const startedCapture = ++captureId;
      inFlight = true;
      transition('pending_local');
      let snapshot: Promise<SaveData<S>>;
      try {
        snapshot = options.instance.serializeAsync();
      } catch (error) {
        inFlight = false;
        options.onError?.(error);
        return;
      }
      void snapshot
        .then((snapshot) => {
          if (disposed || startedCapture !== captureId || pendingSave) return;
          const save = structuredClone(snapshot);
          options.send('save.write', { ...save, reason });
          lastSafe = structuredClone(save);
          dirty = dirtyVersion !== startedAt;
          transition('saved_local');
          notifySaveWritten(save);
        })
        .catch((error: unknown) => {
          if (!disposed && startedCapture === captureId) options.onError?.(error);
        })
        .finally(() => {
          if (startedCapture !== captureId) return;
          inFlight = false;
          const next = pendingReason;
          const supplied = pendingSave;
          const suppliedVersion = pendingSaveVersion;
          const followup = afterMigration;
          pendingReason = undefined;
          pendingSave = undefined;
          afterMigration = undefined;
          try {
            if (next && (dirty || supplied)) write(next, supplied);
            if (supplied && dirtyVersion !== suppliedVersion) {
              dirty = true;
              if (followup) write(followup);
            }
          } catch (error) {
            if (supplied) failedMigration = supplied;
            dirty = true;
            options.onError?.(error);
          }
        });
      return;
    }
    let save = supplied;
    let serialized = false;
    if (save === undefined) {
      if (options.instance.canSaveNow?.() === false) save = structuredClone(lastSafe);
      else {
        save = options.instance.serialize();
        serialized = true;
        const thumbnail = options.captureThumbnail?.();
        if (thumbnail && !isSaveBytes(save.data)) {
          const pictured = { ...save, thumbnail };
          // Leave room for the bridge envelope and do not make a previously valid large save too big.
          if (new TextEncoder().encode(JSON.stringify(pictured)).byteLength < 200_000) save = pictured;
        }
        lastSafe = structuredClone(save);
      }
    } else {
      lastSafe = structuredClone(save);
    }
    transition('pending_local');
    options.send('save.write', { ...structuredClone(save), reason });
    dirty = false;
    transition('saved_local');
    if (serialized) notifySaveWritten(save);
  };

  const intervalId = setInterval(() => write('interval'), options.intervalMs ?? 30_000);
  const visibilityDocument = options.visibilityDocument ?? (typeof document === 'undefined' ? undefined : document);
  const onVisibility = () => {
    if (visibilityDocument?.visibilityState === 'hidden') write('hidden');
  };
  visibilityDocument?.addEventListener('visibilitychange', onVisibility);

  return {
    markDirty: () => {
      dirty = true;
      dirtyVersion += 1;
    },
    pause: () => write('pause'),
    checkpoint: () => write('checkpoint'),
    hidden: () => write('hidden'),
    interval: () => write('interval'),
    restoring: () => {
      captureId += 1;
      inFlight = false;
      pendingReason = undefined;
      pendingSave = undefined;
      afterMigration = undefined;
      failedMigration = undefined;
      restoring = true;
      dirty = false;
    },
    restored: (save) => {
      captureId += 1;
      inFlight = false;
      pendingReason = undefined;
      pendingSave = undefined;
      afterMigration = undefined;
      failedMigration = undefined;
      restoring = false;
      lastSafe = structuredClone(save);
      dirty = false;
    },
    migrated: (save) => write('migration', save),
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

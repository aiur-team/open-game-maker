import type { SaveData } from '@ogm/contracts';

import type { ExternalSavePort } from '../external/boot.js';
import { MGBA_SAVE_SCHEMA_VERSION, type MgbaSave, type SramStore } from './module.js';

/** GBA battery-backed SRAM and flash saves are at most 128 KiB. */
export const MGBA_MAX_SRAM_BYTES = 128 * 1024;
const MAX_ENCODED = Math.ceil(MGBA_MAX_SRAM_BYTES / 3) * 4;

function validate(snapshot: SaveData<unknown>): asserts snapshot is SaveData<MgbaSave> {
  if (snapshot.saveSchemaVersion !== MGBA_SAVE_SCHEMA_VERSION) throw new Error('Incompatible mGBA save version');
  if (snapshot.data === null) return;
  if (typeof snapshot.data !== 'string' || snapshot.data.length > MAX_ENCODED) throw new Error('Invalid mGBA SRAM');
  let bytes: string;
  try {
    bytes = atob(snapshot.data);
  } catch {
    throw new Error('Invalid mGBA SRAM');
  }
  if (bytes.length > MGBA_MAX_SRAM_BYTES) throw new Error('mGBA SRAM exceeds the size limit');
}

export function createMgbaSavePort(sram: SramStore): Omit<ExternalSavePort, 'capture'> & {
  started(): void;
  capture(): SaveData<MgbaSave>;
} {
  let ready = false;
  let disposed = false;
  let unsafe = false;
  return {
    saveSchemaVersion: MGBA_SAVE_SCHEMA_VERSION,
    allowRunningRestore: true,
    empty: () => ({ saveSchemaVersion: MGBA_SAVE_SCHEMA_VERSION, data: null }),
    capture() {
      if (disposed || unsafe) throw new Error('mGBA save is unavailable');
      const save = { saveSchemaVersion: MGBA_SAVE_SCHEMA_VERSION, data: sram.data() };
      validate(save);
      return save;
    },
    restore(snapshot) {
      if (disposed || unsafe) throw new Error('mGBA save is unavailable');
      validate(snapshot);
      if (snapshot.data === null) return;
      const previous = sram.snapshot();
      try {
        sram.restore(snapshot.data);
      } catch (error) {
        try {
          if (!previous) throw new Error('No previous SRAM to restore', { cause: error });
          sram.replace(previous);
        } catch (rollback) {
          unsafe = true;
          throw new AggregateError([error, rollback], 'Could not roll back mGBA SRAM', { cause: rollback });
        }
        throw error;
      }
    },
    canCapture: () => ready && !disposed && !unsafe,
    isSafe: () => !unsafe,
    canRollback: (snapshot) => snapshot.data !== null || sram.data() === null,
    started: () => {
      if (!disposed) ready = true;
    },
    onSaveWritten(snapshot) {
      validate(snapshot);
      sram.acknowledgeObservation?.(snapshot.data);
    },
    dispose: () => {
      disposed = true;
    },
  };
}

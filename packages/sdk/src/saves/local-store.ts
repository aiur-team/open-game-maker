import type { SaveRevision } from '@ogm/contracts';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

import type { SaveSlotId } from './outbox.js';

export type PortableSaveRecord = {
  v: 1;
  type: 'save';
  id: string;
  device: string;
  seq: number;
  game: string;
  release: string;
  build: string;
  profile: string;
  slot: SaveSlotId;
  reason: SaveRevision['reason'];
  baseRevision: number;
  saveSchemaVersion: number;
  data: unknown;
  at: string;
  clock: 'untrusted' | 'trusted';
  sig?: string;
};

export type LocalSaveSlot = Pick<PortableSaveRecord, 'game' | 'profile' | 'slot'>;

export interface LocalSaveStore {
  load(slot: LocalSaveSlot): Promise<PortableSaveRecord | undefined>;
  /** Allocate a device sequence and replace the slot atomically. Resolve after commit. */
  write(
    slot: LocalSaveSlot,
    device: string,
    record: (sequence: number, previous: PortableSaveRecord | undefined) => PortableSaveRecord,
  ): Promise<PortableSaveRecord>;
  /** The latest record for each slot is retained for sync. */
  pending(): Promise<PortableSaveRecord[]>;
  close?(): void;
}

interface LocalSavesDatabase extends DBSchema {
  slots: { key: [game: string, profile: string, slot: SaveSlotId]; value: PortableSaveRecord };
  sequences: { key: string; value: number };
}

function slotKey(slot: LocalSaveSlot): LocalSavesDatabase['slots']['key'] {
  return [slot.game, slot.profile, slot.slot];
}

export class IndexedDbSaveStore implements LocalSaveStore {
  private constructor(private readonly database: IDBPDatabase<LocalSavesDatabase>) {}

  static async open(name = 'ogm-local-saves'): Promise<IndexedDbSaveStore> {
    const database = await openDB<LocalSavesDatabase>(name, 1, {
      upgrade(db) {
        db.createObjectStore('slots');
        db.createObjectStore('sequences');
      },
    });
    return new IndexedDbSaveStore(database);
  }

  load(slot: LocalSaveSlot): Promise<PortableSaveRecord | undefined> {
    return this.database.get('slots', slotKey(slot));
  }

  async write(
    slot: LocalSaveSlot,
    device: string,
    record: Parameters<LocalSaveStore['write']>[2],
  ): Promise<PortableSaveRecord> {
    const transaction = this.database.transaction(['slots', 'sequences'], 'readwrite', { durability: 'strict' });
    const slots = transaction.objectStore('slots');
    const sequences = transaction.objectStore('sequences');
    const key = slotKey(slot);
    try {
      const [lastSequence, previous] = await Promise.all([sequences.get(device), slots.get(key)]);
      const sequence = (lastSequence ?? 0) + 1;
      const next = record(sequence, previous);
      await Promise.all([slots.put(next, key), sequences.put(sequence, device), transaction.done]);
      return next;
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        // A failed IndexedDB request may have already aborted the transaction.
      }
      await transaction.done.catch(() => undefined);
      throw error;
    }
  }

  async pending(): Promise<PortableSaveRecord[]> {
    return (await this.database.getAll('slots')).sort((a, b) => a.seq - b.seq);
  }

  close(): void {
    this.database.close();
  }
}

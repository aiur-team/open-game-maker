import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';

import { decodeStoredValue, utf8Bytes, type StoredValue } from './record-value.js';
import {
  apply,
  recordId,
  scopeTransaction,
  validateKey,
  verify,
  type Change,
  type PendingTransaction,
  type PendingWrite,
  type RecordSize,
  type IndexedWriteState,
} from './indexed-write.js';

export type ExternalIndexedKey = string | number;
export interface ExternalIndexedConfig {
  name: string;
  version: number;
  stores: readonly { name: string; keys: readonly ExternalIndexedKey[] }[];
}
export type IndexedEntry = readonly [store: string, key: ExternalIndexedKey, value: StoredValue];

function completion(transaction: IDBTransaction, onSettled?: (committed: boolean) => void) {
  return new Promise<void>((resolve, reject) => {
    transaction.addEventListener(
      'complete',
      () => {
        onSettled?.(true);
        resolve();
      },
      { once: true },
    );
    transaction.addEventListener(
      'abort',
      () => {
        onSettled?.(false);
        reject(transaction.error ?? new DOMException('Transaction aborted', 'AbortError'));
      },
      {
        once: true,
      },
    );
  });
}

function createScopedDatabase(
  config: ExternalIndexedConfig,
  factory: IDBFactory,
  state: IndexedWriteState,
  life: { disposed: boolean; restoring: boolean },
  connections: Set<IDBDatabase>,
): Promise<IDBDatabase> {
  const { name: databaseName, version: databaseVersion } = config;
  const rawOpen = factory.open.bind(factory);
  const { declared, committed, pending } = state;
  function adopt(database: IDBDatabase) {
    if (life.disposed) {
      database.close();
      return;
    }
    connections.add(database);
    const close = database.close.bind(database);
    const transaction = database.transaction.bind(database);
    database.close = () => {
      connections.delete(database);
      close();
    };
    database.transaction = (names, mode, options) => {
      if (life.disposed || life.restoring)
        throw new DOMException('Imported IndexedDB is unavailable', 'InvalidStateError');
      const active = transaction(names, mode, options);
      if (active.mode !== 'readwrite') return active;
      const applied = new Map<string, Change>();
      const outstanding = new Set<PendingWrite>();
      const settled = completion(active, (succeeded) => {
        if (succeeded && !life.disposed) apply(committed, applied.values());
        pending.delete(active);
        for (const write of outstanding) state.pendingBytes -= write.bytes;
        outstanding.clear();
      }).catch(() => undefined);
      pending.set(active, { applied, outstanding, settled });
      scopeTransaction(state, active);
      return active;
    };
  }

  const database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = rawOpen(databaseName, databaseVersion);
    request.addEventListener('upgradeneeded', () => {
      for (const store of declared.keys()) request.result.createObjectStore(store);
    });
    request.addEventListener('error', () => reject(request.error), { once: true });
    request.addEventListener(
      'success',
      () => {
        if (life.disposed) request.result.close();
        resolve(request.result);
      },
      { once: true },
    );
  });
  void database.catch(() => undefined);

  factory.open = (name, version) => {
    if (life.disposed) throw new DOMException('Imported IndexedDB is unavailable', 'InvalidStateError');
    if (name !== databaseName || (version !== undefined && version !== databaseVersion)) {
      throw new DOMException('Undeclared imported IndexedDB database or version', 'VersionError');
    }
    const request = rawOpen(databaseName, databaseVersion);
    request.addEventListener('success', () => adopt(request.result), { once: true });
    return request;
  };
  factory.deleteDatabase = () => {
    throw new DOMException('Clear declared stores within a transaction', 'NotSupportedError');
  };

  return database;
}

export function createIndexedStorage(config: ExternalIndexedConfig, byteLimit: number, entryLimit: number) {
  const factory = new IDBFactory();
  const connections = new Set<IDBDatabase>();
  const declared = new Map(config.stores.map(({ name, keys }) => [name, new Set(keys)]));
  const committed = new Map<string, RecordSize>();
  const pending = new Map<IDBTransaction, PendingTransaction>();
  const state = { declared, committed, pending, byteLimit, entryLimit, pendingBytes: 0 };
  const life = { disposed: false, restoring: false };

  const database = createScopedDatabase(config, factory, state, life, connections);

  function waitForWrites() {
    return Promise.all([...pending.values()].map((state) => state.settled));
  }

  return {
    factory,
    keyRange: IDBKeyRange,
    canCapture: () => pending.size === 0 && !life.restoring,
    async entries() {
      await database;
      await waitForWrites();
      return [...committed.keys()].sort().map((key) => committed.get(key)!.entry);
    },
    prepare(entries: readonly IndexedEntry[]) {
      const records = new Map<string, RecordSize>();
      const decoded = entries.map((entry) => {
        const [store, key, value] = entry;
        validateKey(state, store, key);
        const id = recordId(store, key);
        if (records.has(id)) throw new Error('Duplicate imported IndexedDB record');
        records.set(id, { entry, size: utf8Bytes(JSON.stringify(entry)) });
        return { store, key, value: decodeStoredValue(value) };
      });
      verify(state, records);
      return async () => {
        life.restoring = true;
        try {
          const db = await database;
          await waitForWrites();
          if (life.disposed) throw new Error('Imported IndexedDB is disposed');
          const transaction = db.transaction([...declared.keys()], 'readwrite');
          const completed = completion(transaction);
          try {
            for (const store of declared.keys()) transaction.objectStore(store).clear();
            for (const entry of decoded) transaction.objectStore(entry.store).put(entry.value, entry.key);
          } catch (error) {
            transaction.abort();
            await completed.catch(() => undefined);
            throw error;
          }
          await completed;
          committed.clear();
          for (const [id, record] of records) committed.set(id, record);
        } finally {
          life.restoring = false;
        }
      };
    },
    dispose() {
      if (life.disposed) return;
      life.disposed = true;
      for (const transaction of pending.keys()) {
        try {
          transaction.abort();
        } catch (error) {
          if (!(error instanceof DOMException) || error.name !== 'InvalidStateError') throw error;
        }
      }
      for (const connection of connections) connection.close();
      void database.then(
        (db) => db.close(),
        () => undefined,
      );
      committed.clear();
    },
  };
}

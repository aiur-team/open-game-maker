import { decodeStoredValue, encodeStoredValue, utf8Bytes } from './record-value.js';
import type { ExternalIndexedKey, IndexedEntry } from './indexed-storage.js';

export type RecordSize = { entry: IndexedEntry; size: number };
export type Change = { id: string; value?: RecordSize; addOnly?: boolean };
export type PendingWrite = { changes: Change[]; bytes: number };
export type PendingTransaction = {
  applied: Map<string, Change>;
  outstanding: Set<PendingWrite>;
  settled: Promise<void>;
};
export type IndexedWriteState = {
  declared: Map<string, Set<ExternalIndexedKey>>;
  committed: Map<string, RecordSize>;
  pending: Map<IDBTransaction, PendingTransaction>;
  byteLimit: number;
  entryLimit: number;
  pendingBytes: number;
};

export const recordId = (store: string, key: ExternalIndexedKey) => JSON.stringify([store, key]);
const quotaError = () => new DOMException('Imported IndexedDB quota exceeded', 'QuotaExceededError');

export function validateKey(state: IndexedWriteState, store: string, key: unknown): asserts key is ExternalIndexedKey {
  if ((typeof key !== 'string' && typeof key !== 'number') || !state.declared.get(store)?.has(key))
    throw new DOMException('Undeclared imported IndexedDB key', 'DataError');
}

export function apply(records: Map<string, RecordSize>, changes: Iterable<Change>, provisional = false): void {
  for (const { id, value, addOnly } of changes) {
    if (!value) records.delete(id);
    else if (!provisional || !addOnly || value.size > (records.get(id)?.size ?? 0)) records.set(id, value);
  }
}

export function verify(state: IndexedWriteState, records: Map<string, RecordSize>): void {
  const count = records.size;
  const size = [...records.values()].reduce((total, record) => total + record.size, count ? count + 1 : 0);
  if (count > state.entryLimit || size > state.byteLimit) throw quotaError();
}

function queue<T>(
  state: IndexedWriteState,
  transaction: IDBTransaction,
  changes: Change[],
  request: () => IDBRequest<T>,
) {
  const pending = state.pending.get(transaction);
  if (!pending) throw new DOMException('IndexedDB write has no active scoped transaction', 'TransactionInactiveError');
  const expected = new Map(state.committed);
  apply(expected, pending.applied.values());
  for (const write of pending.outstanding) apply(expected, write.changes, true);
  apply(expected, changes, true);
  // Reserve concurrent additions without depending on deletes in other transactions.
  const reserve = (candidate: Iterable<Change>) => {
    for (const { id, value } of candidate)
      if (value && value.size > (expected.get(id)?.size ?? 0)) expected.set(id, value);
  };
  for (const [other, queued] of state.pending) {
    if (other === transaction) continue;
    reserve(queued.applied.values());
    for (const write of queued.outstanding) reserve(write.changes);
  }
  verify(state, expected);
  const bytes = changes.reduce((total, change) => total + (change.value?.size ?? 0), 0);
  if (state.pendingBytes + bytes > state.byteLimit) throw quotaError();
  const result = request();
  const write = { changes, bytes };
  pending.outstanding.add(write);
  state.pendingBytes += bytes;
  const release = () => {
    if (pending.outstanding.delete(write)) state.pendingBytes -= bytes;
  };
  result.addEventListener(
    'success',
    () => {
      release();
      for (const change of changes) pending.applied.set(change.id, change);
    },
    { once: true },
  );
  result.addEventListener('error', release, { once: true });
  return result;
}

export function scopeTransaction(state: IndexedWriteState, transaction: IDBTransaction): void {
  const objectStore = transaction.objectStore.bind(transaction);
  const targets = new Map<string, IDBObjectStore>();
  transaction.objectStore = (name) => {
    const previous = targets.get(name);
    if (previous) return previous;
    const store = objectStore(name);
    const add = store.add.bind(store);
    const put = store.put.bind(store);
    const remove = store.delete.bind(store);
    const clear = store.clear.bind(store);
    function write(input: unknown, key: IDBValidKey | undefined, method: typeof add, addOnly = false) {
      validateKey(state, name, key);
      const encoded = encodeStoredValue(input, state.byteLimit);
      const entry = [name, key, encoded] as const;
      const value = { entry, size: utf8Bytes(JSON.stringify(entry)) };
      return queue(state, transaction, [{ id: recordId(name, key), value, addOnly }], () =>
        method(decodeStoredValue(encoded), key),
      );
    }
    store.add = (input, key) => write(input, key, add, true);
    store.put = (input, key) => write(input, key, put);
    store.delete = (key) => {
      validateKey(state, name, key);
      return queue(state, transaction, [{ id: recordId(name, key) }], () => remove(key));
    };
    store.clear = () =>
      queue(
        state,
        transaction,
        [...state.declared.get(name)!].map((key) => ({ id: recordId(name, key) })),
        clear,
      );
    const requireReadonlyCursor = (): never => {
      throw new DOMException('Use a readonly cursor in imported IndexedDB', 'NotSupportedError');
    };
    store.openCursor = requireReadonlyCursor;
    store.openKeyCursor = requireReadonlyCursor;
    targets.set(name, store);
    return store;
  };
}

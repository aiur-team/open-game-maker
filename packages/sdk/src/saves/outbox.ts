import { deleteDB, openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';

import { copyInfo, type SaveCopyInfo } from './codec.js';

export type SaveSlotId = 'auto' | '1' | '2' | '3';
export type OutboxScope = { userId: string; gameId: string; branchId: string };
const MAX_UNSYNCED_BYTES_PER_BRANCH = 32 * 1024 * 1024;

export type OutboxEntry = {
  key: string;
  userId: string;
  branchId?: string;
  tabId?: string;
  writerId?: string;
  predecessorKey?: string;
  /** Keep a user-selected historical migration source when the write head advances. */
  migrationSourceFixed?: boolean;
  gameId: string;
  slotId: SaveSlotId;
  headers: Record<string, string>;
  body: Uint8Array;
  hidden?: boolean;
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
};

export type LocalSaveCopy = {
  key: string;
  userId: string;
  branchId?: string;
  headers: Record<string, string>;
  gameId: string;
  slotId: SaveSlotId;
  label: string;
  body: Uint8Array;
  createdAt: number;
  kind?: 'cache' | 'recovery';
  /** Pending snapshot that produced this acknowledged cloud revision. */
  sourceKey?: string;
};

export type LegacySaveRecord = Omit<OutboxEntry, 'userId'> | Omit<LocalSaveCopy, 'userId' | 'headers'>;

function isUnattributedSave(record: LegacySaveRecord, scope: OutboxScope, slotId: SaveSlotId): boolean {
  const headers = 'headers' in record ? record.headers : undefined;
  const branch = record.branchId ?? headers?.['x-save-branch'];
  return (
    !('userId' in record && typeof record.userId === 'string') &&
    headers?.['x-save-user'] === undefined &&
    record.gameId === scope.gameId &&
    record.slotId === slotId &&
    (branch === undefined ? scope.branchId === 'main' : branch === scope.branchId)
  );
}

export function cachedSaveKey(scope: OutboxScope, slotId: SaveSlotId): string {
  return JSON.stringify(['cached', scope.userId, scope.gameId, scope.branchId, slotId]);
}

interface SavesDatabase extends DBSchema {
  pending: { key: string; value: OutboxEntry; indexes: { scope: [string, string, string]; predecessor: string } };
  copies: { key: string; value: LocalSaveCopy; indexes: { scope: [string, string, string] } };
}

export class Outbox {
  private constructor(
    readonly name: string,
    private readonly database: IDBPDatabase<SavesDatabase>,
  ) {}

  static async open(name = 'ogm-saves'): Promise<Outbox> {
    const database = await openDB<SavesDatabase>(name, 2, {
      upgrade(db, _old, _new, transaction) {
        const pending = db.objectStoreNames.contains('pending')
          ? transaction.objectStore('pending')
          : db.createObjectStore('pending', { keyPath: 'key' });
        const copies = db.objectStoreNames.contains('copies')
          ? transaction.objectStore('copies')
          : db.createObjectStore('copies', { keyPath: 'key' });
        if (!pending.indexNames.contains('scope')) pending.createIndex('scope', ['userId', 'gameId', 'branchId']);
        if (!pending.indexNames.contains('predecessor')) pending.createIndex('predecessor', 'predecessorKey');
        if (!copies.indexNames.contains('scope')) copies.createIndex('scope', ['userId', 'gameId', 'branchId']);
        // Existing scoped entries used the header before branch became an indexed field.
        const abort = () => {
          try {
            transaction.abort();
          } catch {
            /* already aborted */
          }
        };
        void (async () => {
          let cursor = await pending.openCursor();
          while (cursor) {
            const value = cursor.value;
            const branchId = value.headers?.['x-save-branch'];
            if (!value.branchId && typeof value.userId === 'string' && branchId)
              await cursor.update({ ...value, branchId });
            cursor = await cursor.continue();
          }
        })().catch(abort);
        void (async () => {
          let cursor = await copies.openCursor();
          while (cursor) {
            const value = cursor.value;
            const branchId = value.headers?.['x-save-branch'];
            if (!value.branchId && typeof value.userId === 'string' && branchId)
              await cursor.update({ ...value, branchId });
            cursor = await cursor.continue();
          }
        })().catch(abort);
      },
    });
    return new Outbox(name, database);
  }

  static async deleteDatabase(name = 'ogm-saves'): Promise<void> {
    await deleteDB(name);
  }

  async enqueue(entry: OutboxEntry): Promise<void> {
    await this.database.put('pending', entry);
  }

  /** A late failure must not resurrect an entry acknowledged by another tab. */
  async reschedule(key: string, nextAttemptAt: number, incrementAttempts = false): Promise<boolean> {
    const transaction = this.database.transaction('pending', 'readwrite');
    const current = await transaction.store.get(key);
    if (current) {
      current.attempts += Number(incrementAttempts);
      current.nextAttemptAt = nextAttemptAt;
      await transaction.store.put(current);
    }
    await transaction.done;
    return current !== undefined;
  }

  /** Queue a snapshot atomically with any acknowledgement from another client. */
  async queue(
    entry: OutboxEntry,
    scope: OutboxScope,
    restoredKey: string | undefined,
    lineage: ReadonlySet<string>,
    sending: ReadonlySet<string>,
    advanceHead: boolean,
  ): Promise<{ prior: boolean; replacedKey?: string; acknowledgedRevision?: number }> {
    const transaction = this.database.transaction(['pending', 'copies'], 'readwrite');
    const pending = transaction.objectStore('pending');
    const copies = transaction.objectStore('copies');
    const identity: [string, string, string] = [scope.userId, scope.gameId, scope.branchId];
    const cached = await copies.get(cachedSaveKey(scope, entry.slotId));
    const revision = Number(cached?.headers['if-match']);
    const baseline = Number(entry.headers['if-match']);
    let acknowledgedRevision: number | undefined;
    if (
      advanceHead &&
      cached?.sourceKey &&
      lineage.has(cached.sourceKey) &&
      Number.isSafeInteger(revision) &&
      revision > baseline
    ) {
      entry.headers['if-match'] = String(revision);
      if (entry.headers['x-save-reason'] === 'migration' && !entry.migrationSourceFixed)
        entry.headers['x-save-migrated-from'] = String(revision);
      acknowledgedRevision = revision;
    }
    let prior: OutboxEntry | undefined;
    let unsyncedBytes = 0;
    let saved = await copies.index('scope').openCursor(identity);
    while (saved) {
      if (saved.value.kind !== 'cache') unsyncedBytes += saved.value.body.byteLength;
      saved = await saved.continue();
    }
    let cursor = await pending.index('scope').openCursor(identity);
    while (cursor) {
      const candidate = cursor.value;
      unsyncedBytes += candidate.body.byteLength;
      if (candidate.slotId === entry.slotId && (!prior || candidate.createdAt > prior.createdAt)) prior = candidate;
      cursor = await cursor.continue();
    }
    const previous = prior;
    if (previous && entry.createdAt <= previous.createdAt) entry.createdAt = previous.createdAt + 1;
    // An acknowledgement rebases only its immediate successor. A later pending snapshot
    // can still have an older If-Match while it waits for its own predecessor.
    const awaitingPredecessor =
      previous &&
      advanceHead &&
      previous.predecessorKey !== undefined &&
      lineage.has(previous.key) &&
      Number(previous.headers['if-match']) < Number(entry.headers['if-match']);
    const sameChain =
      previous &&
      (previous.writerId === entry.writerId || restoredKey === previous.key) &&
      (previous.headers['if-match'] === entry.headers['if-match'] || awaitingPredecessor);
    if (sameChain) entry.predecessorKey = previous.key;
    const replace =
      sameChain &&
      previous.predecessorKey &&
      previous.attempts === 0 &&
      !sending.has(previous.key) &&
      previous.headers['x-save-reason'] !== 'migration' &&
      entry.headers['x-save-reason'] !== 'migration' &&
      ['x-save-schema', 'x-save-build', 'x-save-format'].every((key) => previous.headers[key] === entry.headers[key]) &&
      (await pending.index('predecessor').count(previous.key)) === 0;
    const added = entry.body.byteLength - (replace ? previous.body.byteLength : 0);
    if (added > 0 && unsyncedBytes + added > MAX_UNSYNCED_BYTES_PER_BRANCH)
      throw new DOMException('Offline save storage is full', 'QuotaExceededError');
    if (replace) entry.predecessorKey = previous.predecessorKey;
    await pending.put(entry);
    if (replace) await pending.delete(previous.key);
    await transaction.done;
    return {
      prior: previous !== undefined,
      ...(replace ? { replacedKey: previous.key } : {}),
      ...(acknowledgedRevision === undefined ? {} : { acknowledgedRevision }),
    };
  }

  async pending(scope?: OutboxScope): Promise<OutboxEntry[]> {
    const entries = scope
      ? await this.database.getAllFromIndex('pending', 'scope', [scope.userId, scope.gameId, scope.branchId])
      : await this.database.getAll('pending');
    return entries.sort((left, right) => left.createdAt - right.createdAt);
  }

  /** Unattributed pre-account outbox records, for explicit export or account attribution by the host. */
  async legacyRecords(): Promise<LegacySaveRecord[]> {
    const [pending, copies] = await Promise.all([this.database.getAll('pending'), this.database.getAll('copies')]);
    return [...pending, ...copies].filter((record) => typeof record.userId !== 'string');
  }

  /** Read only unindexed legacy candidates. Account-scoped bodies never enter this scan. */
  async legacyCopySummaries(scope: OutboxScope, slotId: SaveSlotId): Promise<SaveCopyInfo[]> {
    const transaction = this.database.transaction(['pending', 'copies']);
    const pending = transaction.objectStore('pending');
    const copies = transaction.objectStore('copies');
    const summaries: SaveCopyInfo[] = [];
    const stores = [
      [pending, pending.index('scope')],
      [copies, copies.index('scope')],
    ] as const;
    for (const [store, scopeIndex] of stores) {
      const [keys, scopedKeys] = await Promise.all([store.getAllKeys(), scopeIndex.getAllKeys()]);
      const scoped = new Set(scopedKeys);
      for (const key of keys) {
        if (scoped.has(key)) continue;
        const candidate = await store.get(key);
        if (candidate && isUnattributedSave(candidate, scope, slotId)) summaries.push(copyInfo(candidate));
      }
    }
    await transaction.done;
    return summaries.sort((left, right) => left.createdAt - right.createdAt);
  }

  async legacyCopy(scope: OutboxScope, slotId: SaveSlotId, key: string): Promise<LegacySaveRecord | undefined> {
    const transaction = this.database.transaction(['pending', 'copies']);
    const [pending, copy] = await Promise.all([
      transaction.objectStore('pending').get(key),
      transaction.objectStore('copies').get(key),
    ]);
    await transaction.done;
    const candidate = pending ?? copy;
    if (candidate && !(pending && copy) && isUnattributedSave(candidate, scope, slotId)) return candidate;
    return undefined;
  }

  async recoveryCopySummaries(
    scope: OutboxScope,
    slotId: SaveSlotId,
  ): Promise<Array<SaveCopyInfo & { label: string; conflict: boolean }>> {
    const transaction = this.database.transaction('copies');
    const summaries: Array<SaveCopyInfo & { label: string; conflict: boolean }> = [];
    let cursor = await transaction.store.index('scope').openCursor([scope.userId, scope.gameId, scope.branchId]);
    while (cursor) {
      const copy = cursor.value;
      if (
        copy.kind !== 'cache' &&
        copy.slotId === slotId &&
        copy.headers?.['x-save-user'] === scope.userId &&
        copy.headers?.['x-save-branch'] === scope.branchId
      )
        summaries.push({ ...copyInfo(copy), label: copy.label, conflict: copy.kind === undefined });
      cursor = await cursor.continue();
    }
    await transaction.done;
    return summaries.sort((left, right) => left.createdAt - right.createdAt);
  }

  /** Keep reviewed copies off the upload queue. A legacy record can be attributed only once. */
  async storeRecoveryCopy(scope: OutboxScope, copy: LocalSaveCopy, legacyKey?: string): Promise<void> {
    const transaction = this.database.transaction(['pending', 'copies'], 'readwrite');
    const pending = transaction.objectStore('pending');
    const copies = transaction.objectStore('copies');
    try {
      const previous = await copies.get(copy.key);
      if (
        previous &&
        (previous.kind !== 'recovery' ||
          previous.userId !== scope.userId ||
          previous.gameId !== scope.gameId ||
          previous.branchId !== scope.branchId ||
          previous.slotId !== copy.slotId)
      )
        throw new Error('save copy changed');
      const identity: [string, string, string] = [scope.userId, scope.gameId, scope.branchId];
      const existing = await copies.index('scope').getAll(identity);
      const queued = await pending.index('scope').getAll(identity);
      const recovery = existing.filter((entry) => entry.kind !== 'cache');
      const bytes = [...recovery, ...queued].reduce((size, entry) => size + entry.body.byteLength, 0);
      const added = copy.body.byteLength - (previous?.body.byteLength ?? 0);
      if ((added > 0 && bytes + added > MAX_UNSYNCED_BYTES_PER_BRANCH) || (!previous && recovery.length >= 32))
        throw new DOMException('Offline save storage is full', 'QuotaExceededError');
      if (legacyKey !== undefined) {
        const fromPending = await pending.get(legacyKey);
        const fromCopies = await copies.get(legacyKey);
        const legacy = fromPending ?? fromCopies;
        if (!legacy || !isUnattributedSave(legacy, scope, copy.slotId) || (fromPending && fromCopies))
          throw new Error('older save changed');
        await (fromPending ? pending : copies).delete(legacyKey);
      }
      await copies.put(copy);
      await transaction.done;
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        /* The transaction may already be aborted. */
      }
      await transaction.done.catch(() => undefined);
      throw error;
    }
  }

  /** Adopt the confirmed cloud baseline and supersede conflicts without deleting their data. */
  async acceptRecoveryCloud(scope: OutboxScope, snapshot: LocalSaveCopy): Promise<boolean> {
    const transaction = this.database.transaction(['pending', 'copies'], 'readwrite');
    try {
      const accepted = await this.resolveRecoveryCloud(scope, snapshot, transaction);
      await transaction.done;
      return accepted;
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        /* The transaction may already be aborted. */
      }
      await transaction.done.catch(() => undefined);
      throw error;
    }
  }

  private async resolveRecoveryCloud(
    scope: OutboxScope,
    snapshot: LocalSaveCopy,
    transaction: IDBPTransaction<SavesDatabase, ['pending', 'copies'], 'readwrite'>,
  ): Promise<boolean> {
    const identity: [string, string, string] = [scope.userId, scope.gameId, scope.branchId];
    const copies = transaction.objectStore('copies');
    const previous = await copies.get(snapshot.key);
    const pending = transaction.objectStore('pending');
    const revision = Number(snapshot.headers['if-match']);
    const queued = (await pending.index('scope').getAll(identity)).filter(
      (entry) =>
        entry.slotId === snapshot.slotId &&
        entry.headers['x-save-user'] === scope.userId &&
        entry.headers['x-save-branch'] === scope.branchId,
    );
    const newer = Number(previous?.headers['if-match']) > revision;
    // Already-stale writes cannot advance this cloud head. Keep later writes in their existing queue.
    if (queued.some((entry) => !(Number(entry.headers['if-match']) < revision)) || newer) return false;
    for (const entry of queued) {
      await copies.add({ ...entry, key: `${entry.key}:recovery`, label: '', kind: 'recovery' });
      await pending.delete(entry.key);
    }
    const sameRevision = previous && previous.headers['if-match'] === snapshot.headers['if-match'];
    await copies.put(sameRevision ? { ...snapshot, sourceKey: previous.sourceKey } : snapshot);
    let cursor = await copies.index('scope').openCursor(identity);
    while (cursor) {
      const copy = cursor.value;
      if (
        copy.kind === undefined &&
        copy.slotId === snapshot.slotId &&
        copy.headers?.['x-save-user'] === scope.userId &&
        copy.headers?.['x-save-branch'] === scope.branchId
      )
        await cursor.update({ ...copy, kind: 'recovery' });
      cursor = await cursor.continue();
    }
    return true;
  }

  async getPending(key: string): Promise<OutboxEntry | undefined> {
    return this.database.get('pending', key);
  }

  async successors(key: string): Promise<OutboxEntry[]> {
    return this.database.getAllFromIndex('pending', 'predecessor', key);
  }

  /** Commit a cloud acknowledgement and its dependent head updates atomically. */
  async acknowledge(entry: OutboxEntry, revision: number): Promise<void> {
    const transaction = this.database.transaction(['pending', 'copies'], 'readwrite');
    try {
      const pending = transaction.objectStore('pending');
      const copies = transaction.objectStore('copies');
      for (const next of await pending.index('predecessor').getAll(entry.key)) {
        if (
          next.userId !== entry.userId ||
          next.gameId !== entry.gameId ||
          next.branchId !== entry.branchId ||
          next.slotId !== entry.slotId
        )
          continue;
        next.headers['if-match'] = String(revision);
        if (next.headers['x-save-reason'] === 'migration' && !next.migrationSourceFixed)
          next.headers['x-save-migrated-from'] = String(revision);
        delete next.predecessorKey;
        await pending.put(next);
      }
      if (entry.branchId) {
        const key = cachedSaveKey(
          { userId: entry.userId, gameId: entry.gameId, branchId: entry.branchId },
          entry.slotId,
        );
        const previous = await copies.get(key);
        if (!previous || Number(previous.headers['if-match']) <= revision) {
          await copies.put({
            ...entry,
            key,
            kind: 'cache',
            sourceKey: entry.key,
            label: '',
            headers: { ...entry.headers, 'if-match': String(revision) },
          });
        }
      }
      await pending.delete(entry.key);
      await transaction.done;
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        /* already aborted */
      }
      await transaction.done.catch(() => undefined);
      throw error;
    }
  }

  /** Cache only a newer cloud revision; a slow read cannot replace a newer acknowledgement. */
  async cacheSnapshot(copy: LocalSaveCopy): Promise<void> {
    const transaction = this.database.transaction('copies', 'readwrite');
    const previous = await transaction.store.get(copy.key);
    if (!previous || Number(previous.headers['if-match']) <= Number(copy.headers['if-match'])) {
      const sameRevision = previous && previous.headers['if-match'] === copy.headers['if-match'];
      await transaction.store.put(sameRevision ? { ...copy, sourceKey: previous.sourceKey } : copy);
    }
    await transaction.done;
  }

  async recordConflict(entryKey: string, copy: LocalSaveCopy): Promise<boolean> {
    const transaction = this.database.transaction(['pending', 'copies'], 'readwrite');
    const pending = transaction.objectStore('pending');
    const current = await pending.get(entryKey);
    if (!current || current.headers['if-match'] !== copy.headers['if-match']) {
      await transaction.done;
      return false;
    }
    await transaction.objectStore('copies').put({ ...copy, headers: current.headers, body: current.body });
    await pending.delete(entryKey);
    await transaction.done;
    return true;
  }

  async remove(key: string): Promise<void> {
    await this.database.delete('pending', key);
  }

  async keepLocalCopy(copy: LocalSaveCopy): Promise<void> {
    await this.database.put('copies', copy);
  }

  async localCopies(scope?: OutboxScope): Promise<LocalSaveCopy[]> {
    const copies = scope
      ? await this.database.getAllFromIndex('copies', 'scope', [scope.userId, scope.gameId, scope.branchId])
      : await this.database.getAll('copies');
    return copies.sort((left, right) => left.createdAt - right.createdAt);
  }

  readonly localCopy = (key: string): Promise<LocalSaveCopy | undefined> => this.database.get('copies', key);

  async removeLocalCopy(key: string): Promise<void> {
    await this.database.delete('copies', key);
  }

  close(): void {
    this.database.close();
  }
}

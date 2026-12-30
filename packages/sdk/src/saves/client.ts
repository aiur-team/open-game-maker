import { isSaveBytes, savesPath, unpackImportedSave, type SaveData } from '@ogm/contracts/browser';

import { cachedSaveKey, type LocalSaveCopy, type OutboxEntry, type SaveSlotId } from './outbox.js';
import { decodeJson, decodeLocalSave, sameSave, type SaveCopyInfo } from './codec.js';
import type { PortableSaveRecord } from './local-store.js';
import type { ListedSlot, LoadContext, LoadResult, LocalSaveOptions, SaveInput } from './client-types.js';
import { SaveClientSync } from './client-sync.js';

export type { SaveClientOptions, SaveInput, PutResult, LoadResult } from './client-types.js';

const SAVE_TRANSFER_TIMEOUT_MS = 55_000;

export class SaveClient<S> extends SaveClientSync<S> {
  /** The newest unsynced local copy for this account and game, including a preserved conflict. */
  async loadLocal(
    slotId: SaveSlotId,
    copyKey?: string,
    adopt = false,
  ): Promise<{ state: 'queued' | 'conflict' | 'cached'; save: SaveData<S>; headRevision: number } | undefined> {
    const previousHead = this.heads.get(slotId);
    const [pending, copies] = await Promise.all([
      this.cloud.options.outbox.pending(this.scope()),
      this.cloud.options.outbox.localCopies(this.scope()),
    ]);
    return this.localFrom(slotId, copyKey, pending, copies, adopt, previousHead);
  }

  /** Confirm only the exact local snapshot that the game successfully restored. */
  async confirmLocal(slotId: SaveSlotId, expected: SaveData<S>): Promise<void> {
    const previousHead = this.heads.get(slotId);
    const [pending, copies] = await Promise.all([
      this.cloud.options.outbox.pending(this.scope()),
      this.cloud.options.outbox.localCopies(this.scope()),
    ]);
    const result = await this.localFrom(slotId, undefined, pending, copies, true, previousHead, expected);
    if (!result) throw new Error('local save changed during restore');
  }

  /** Read each slot from one scoped outbox scan. */
  async loadLocalSlots(): Promise<
    Array<{ slotId: SaveSlotId; state: 'queued' | 'conflict' | 'cached'; save: SaveData<S>; headRevision: number }>
  > {
    const [pending, copies] = await Promise.all([
      this.cloud.options.outbox.pending(this.scope()),
      this.cloud.options.outbox.localCopies(this.scope()),
    ]);
    const slots: SaveSlotId[] = ['auto', '1', '2', '3'];
    const values = await Promise.all(
      slots.map(async (slotId) => {
        const local = await this.localFrom(slotId, undefined, pending, copies);
        return local ? { slotId, ...local } : undefined;
      }),
    );
    return values.filter((value) => value !== undefined);
  }

  private async localFrom(
    slotId: SaveSlotId,
    copyKey: string | undefined,
    allPending: OutboxEntry[],
    allCopies: LocalSaveCopy[],
    adopt = false,
    previousHead?: number,
    expected?: SaveData<S>,
  ): Promise<{ state: 'queued' | 'conflict' | 'cached'; save: SaveData<S>; headRevision: number } | undefined> {
    const pending = allPending.filter(
      (entry) =>
        entry.userId === this.cloud.options.userId &&
        entry.gameId === this.cloud.options.gameId &&
        entry.slotId === slotId &&
        entry.headers['x-save-user'] === this.cloud.options.userId &&
        entry.headers['x-save-branch'] === this.cloud.options.branchId,
    );
    const copies = allCopies.filter(
      (copy) =>
        copy.userId === this.cloud.options.userId &&
        copy.gameId === this.cloud.options.gameId &&
        copy.slotId === slotId &&
        copy.headers?.['x-save-user'] === this.cloud.options.userId &&
        copy.headers?.['x-save-branch'] === this.cloud.options.branchId,
    );
    const conflicts = copies.filter((copy) => copy.kind === undefined);
    const selected =
      copyKey === undefined ? conflicts : copies.filter((copy) => copy.kind !== 'cache' && copy.key === copyKey);
    if (copyKey !== undefined && selected.length === 0) throw new Error('local copy not found');
    const items = [
      ...(copyKey === undefined ? pending : []).map((entry) => ({ ...entry, state: 'queued' as const })),
      ...selected.map((copy) => ({ ...copy, state: 'conflict' as const })),
    ].sort((a, b) => a.createdAt - b.createdAt);
    const latest = items.at(-1) ?? (copyKey === undefined ? copies.find((copy) => copy.kind === 'cache') : undefined);
    if (!latest) return undefined;
    const save = await decodeLocalSave<S>(latest.body, latest.headers);
    if (expected && !sameSave(save, expected)) throw new Error('local save changed during restore');
    if (conflicts.length) this.transition(slotId, 'conflict');
    if (adopt) {
      this.restoredKeys.delete(slotId);
      this.lineageKeys.delete(slotId);
      if (pending.some((entry) => entry.key === latest.key)) {
        this.restoredKeys.set(slotId, latest.key);
        let entry = pending.find((candidate) => candidate.key === latest.key);
        const seen = new Set<string>();
        while (entry && !seen.has(entry.key)) {
          seen.add(entry.key);
          this.lineage(slotId).add(entry.key);
          entry = pending.find((candidate) => candidate.key === entry?.predecessorKey);
        }
      }
    }
    const headRevision = Number(latest.headers['if-match']);
    if (!Number.isSafeInteger(headRevision) || headRevision < 0) throw new Error('invalid local save revision');
    if (adopt && this.heads.get(slotId) === previousHead) this.heads.set(slotId, headRevision);
    return {
      state:
        conflicts.length || copyKey !== undefined
          ? 'conflict'
          : 'kind' in latest && latest.kind === 'cache'
            ? 'cached'
            : 'queued',
      save,
      headRevision,
    };
  }

  /** Remember an already validated cloud save for an offline launch. */
  async cacheCloud(slotId: SaveSlotId, save: SaveData<S>, revision: number): Promise<void> {
    await this.cloud.options.outbox.cacheSnapshot(await this.cloudSnapshot(slotId, save, revision));
    this.adoptRevision(slotId, revision);
  }

  private async cloudSnapshot(slotId: SaveSlotId, save: SaveData<S>, revision: number): Promise<LocalSaveCopy> {
    const body = await this.cloud.encode(save);
    const headers: Record<string, string> = {
      'x-save-user': this.cloud.options.userId,
      'x-save-branch': this.cloud.options.branchId,
      'x-save-schema': String(save.saveSchemaVersion),
      'if-match': String(revision),
    };
    if (isSaveBytes(save.data)) headers['x-save-format'] = 'ogm-imported-v1';
    return {
      key: cachedSaveKey(this.scope(), slotId),
      ...this.scope(),
      slotId,
      kind: 'cache',
      label: '',
      body,
      headers,
      createdAt: this.createdAt(),
    };
  }

  /** Enumerate preserved conflict files only within this account, game, and branch. */
  async conflictCopies(slotId: SaveSlotId): Promise<Array<{ key: string; label: string; createdAt: number }>> {
    return (await this.cloud.options.outbox.recoveryCopySummaries(this.scope(), slotId))
      .filter((copy) => copy.conflict)
      .map(({ key, label, createdAt }) => ({ key, label, createdAt }));
  }

  async recoveryCopies(slotId: SaveSlotId): Promise<Array<SaveCopyInfo & { conflict: boolean }>> {
    return (await this.cloud.options.outbox.recoveryCopySummaries(this.scope(), slotId)).map(
      ({ key, createdAt, saveSchemaVersion, conflict }) => ({
        key,
        createdAt,
        conflict,
        ...(saveSchemaVersion === undefined ? {} : { saveSchemaVersion }),
      }),
    );
  }

  legacyCopies(slotId: SaveSlotId): Promise<SaveCopyInfo[]> {
    return this.cloud.options.outbox.legacyCopySummaries(this.scope(), slotId);
  }

  async readLegacyCopy(slotId: SaveSlotId, key: string): Promise<SaveData<S>> {
    const record = await this.cloud.options.outbox.legacyCopy(this.scope(), slotId, key);
    if (!record) throw new Error('older save not found');
    return decodeLocalSave<S>(record.body, 'headers' in record ? record.headers : undefined, true);
  }

  async keepRecoveryCopy(
    slotId: SaveSlotId,
    save: SaveData<S>,
    options: { key?: string; createdAt?: number; legacyKey?: string } = {},
  ): Promise<void> {
    const scope = this.scope();
    const body = await this.cloud.encode(save);
    if (this.disposed) throw new Error('save client closed');
    const headers: Record<string, string> = {
      'x-save-user': scope.userId,
      'x-save-branch': scope.branchId,
      'x-save-schema': String(save.saveSchemaVersion),
      'if-match': '0',
    };
    if (isSaveBytes(save.data)) headers['x-save-format'] = 'ogm-imported-v1';
    await this.cloud.options.outbox.storeRecoveryCopy(
      scope,
      {
        ...scope,
        slotId,
        key: options.key ?? crypto.randomUUID(),
        kind: 'recovery',
        label: '',
        body,
        headers,
        createdAt: options.createdAt ?? this.createdAt(),
      },
      options.legacyKey,
    );
  }

  async acceptRecoveryCloud(slotId: SaveSlotId, save: SaveData<S>, revision: number): Promise<boolean> {
    return this.enqueueExclusive(async () => {
      const snapshot = await this.cloudSnapshot(slotId, save, revision);
      if (this.disposed) throw new Error('save client closed');
      const accepted = await this.cloud.options.outbox.acceptRecoveryCloud(this.scope(), snapshot);
      if (!accepted) return false;
      this.adoptRevision(slotId, revision);
      if (this.state(slotId) === 'conflict') this.transition(slotId, 'idle');
      return true;
    });
  }

  /** An explicit discard leaves the cloud head intact. Export the selected copy with `loadLocal(slot, key)` first. */
  async discardConflict(key: string): Promise<void> {
    const copy = (await this.cloud.options.outbox.localCopies(this.scope())).find((entry) => entry.key === key);
    if (
      !copy ||
      copy.kind === 'cache' ||
      copy.userId !== this.cloud.options.userId ||
      copy.gameId !== this.cloud.options.gameId ||
      copy.headers?.['x-save-user'] !== this.cloud.options.userId ||
      copy.headers?.['x-save-branch'] !== this.cloud.options.branchId
    )
      throw new Error('local copy not found');
    await this.cloud.options.outbox.removeLocalCopy(key);
    if (this.state(copy.slotId) === 'conflict' && (await this.conflictCopies(copy.slotId)).length === 0)
      this.transition(copy.slotId, 'idle');
  }

  /** Retry after storage or access has been corrected; conflicts require an explicit choice. */
  async retry(slotId: SaveSlotId): Promise<void> {
    if (this.state(slotId) !== 'conflict') this.transition(slotId, 'idle');
    await this.drain(true);
  }

  /** Read a retained revision without changing the head or authorizing an overwrite. */
  async loadRevision(slotId: SaveSlotId, revision: number): Promise<SaveData<S>> {
    if (!Number.isSafeInteger(revision) || revision <= 0) throw new Error('invalid save revision');
    return (await this.readCloudSave(slotId, revision)).save;
  }

  private async readCloudSave(
    slotId: SaveSlotId,
    revision?: number,
  ): Promise<{ save: SaveData<S>; revisionHeader: string | null }> {
    const { options, fetcher } = this.cloud;
    const query = revision === undefined ? '' : `?revision=${revision}`;
    const { response, bytes } = await this.withDeadline(async (signal) => {
      const response = await fetcher(`${options.baseUrl}${savesPath(options.gameId, slotId)}${query}`, {
        headers: { 'x-save-user': options.userId, 'x-save-branch': options.branchId },
        signal,
      });
      if (!response.ok) throw new Error(`save load failed with ${response.status}`);
      return { response, bytes: new Uint8Array(await response.arrayBuffer()) };
    }, SAVE_TRANSFER_TIMEOUT_MS);
    let save: SaveData<S>;
    if (response.headers.get('x-save-format') === 'ogm-imported-v1') {
      const bundle = await unpackImportedSave(bytes);
      if (String(bundle.saveSchemaVersion) !== response.headers.get('x-save-schema'))
        throw new Error('save schema mismatch');
      save = { saveSchemaVersion: bundle.saveSchemaVersion, data: bytes as S };
    } else save = decodeJson<S>(bytes);
    return { save, revisionHeader: response.headers.get('x-save-revision') };
  }

  async load(slotId: SaveSlotId, context: LoadContext<S>): Promise<LoadResult<S>> {
    if (this.settings.mode === 'local') return this.loadPortable(this.settings, slotId, context);
    const { options, fetcher } = this.cloud;
    const query = new URLSearchParams({ schema: String(context.schema) });
    if (context.migratesFrom !== undefined) query.set('migratesFrom', String(context.migratesFrom));
    const listed = await this.withDeadline(async (signal) => {
      const response = await fetcher(`${options.baseUrl}${savesPath(options.gameId)}?${query}`, {
        headers: { 'x-save-user': options.userId },
        signal,
      });
      if (!response.ok) throw new Error(`save list failed with ${response.status}`);
      return (await response.json()) as { slots: ListedSlot[] };
    });
    const slot = listed.slots.find((candidate) => candidate.slotId === slotId);
    if (!slot) return { status: 'empty' };
    if (slot.status === 'unsupported_old' || slot.status === 'incompatible_after_rollback') {
      return { status: slot.status, olderCompatible: slot.olderCompatible };
    }

    const { save, revisionHeader } = await this.readCloudSave(slotId);
    const revision = Number(revisionHeader ?? slot.headRevision);
    if (!Number.isSafeInteger(revision) || revision <= 0) throw new Error('invalid save revision');
    if (save.saveSchemaVersion === context.schema) {
      return { status: 'ok', save, revision };
    }
    if (save.saveSchemaVersion !== context.migratesFrom || !context.migrate) {
      return {
        status: save.saveSchemaVersion > context.schema ? 'incompatible_after_rollback' : 'unsupported_old',
        olderCompatible: slot.olderCompatible,
      };
    }
    const previousHead = this.heads.get(slotId);

    const migrated = context.migrate(save);
    const result = await this.put(
      slotId,
      { ...migrated, reason: 'migration' },
      { ifMatch: revision, migratedFromRevision: revision },
    );
    if (result.state !== 'saved_cloud') throw new Error(`migration upload ended in ${result.state}`);
    if (previousHead === undefined) this.heads.delete(slotId);
    else this.heads.set(slotId, previousHead);
    return { status: 'needs_migration', save: migrated, revision: result.revision };
  }

  protected async putPortable(
    options: LocalSaveOptions,
    slotId: SaveSlotId,
    save: SaveInput<S>,
    initialBaseRevision?: number,
    migrateRecordId?: string,
  ): Promise<PortableSaveRecord> {
    const { store, gameId, deviceId, releaseId, buildId, profileId } = options;
    const maxBytes = options.maxBytes ?? (options.profile === 'mini' ? 64 * 1024 : 1024 * 1024);
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
      throw new TypeError('maxBytes must be a nonnegative safe integer');
    }
    const slot = { game: gameId, profile: profileId, slot: slotId };
    const { reason, saveSchemaVersion } = save;
    if (!Number.isSafeInteger(saveSchemaVersion) || saveSchemaVersion < 0) {
      throw new TypeError('saveSchemaVersion must be a nonnegative safe integer');
    }
    if (isSaveBytes(save.data)) throw new TypeError('Portable saves require JSON data');
    const json = JSON.stringify(save.data);
    if (json === undefined) throw new TypeError('Save data must have a JSON representation');
    const data: unknown = JSON.parse(json);
    const at = new Date(this.now()).toISOString();
    const record = await store.write(slot, deviceId, (seq, previous) => {
      if (migrateRecordId !== undefined && previous?.id !== migrateRecordId) {
        throw new Error('Local save changed during migration. Reload the slot and retry.');
      }
      if (previous && saveSchemaVersion < previous.saveSchemaVersion) {
        throw new Error(
          `Cannot replace local save schema ${previous.saveSchemaVersion} with older schema ${saveSchemaVersion}`,
        );
      }
      const baseRevision = previous?.baseRevision ?? initialBaseRevision ?? 0;
      if (!Number.isSafeInteger(baseRevision) || baseRevision < 0) {
        throw new TypeError('baseRevision must be a nonnegative safe integer');
      }
      const next: PortableSaveRecord = {
        ...slot,
        v: 1,
        type: 'save',
        id: `${deviceId}:${seq}`,
        device: deviceId,
        seq,
        release: releaseId,
        build: buildId,
        reason,
        baseRevision,
        saveSchemaVersion,
        data,
        at,
        clock: 'untrusted',
      };
      const size = new TextEncoder().encode(JSON.stringify(next)).byteLength;
      if (size > maxBytes) throw new Error(`Save size ${size} bytes exceeds maxBytes ${maxBytes}`);
      return next;
    });
    this.transition(slotId, 'saved_local');
    return record;
  }

  private async loadPortable(
    options: LocalSaveOptions,
    slotId: SaveSlotId,
    context: LoadContext<S>,
  ): Promise<LoadResult<S>> {
    const record = await options.store.load({ game: options.gameId, profile: options.profileId, slot: slotId });
    if (!record) return { status: 'empty' };
    const { saveSchemaVersion, data, baseRevision: revision } = record;
    const save = { saveSchemaVersion, data };
    if (saveSchemaVersion === context.schema) return { status: 'ok', save: save as SaveData<S>, revision };
    if (saveSchemaVersion === context.migratesFrom && context.migrate) {
      const migrated = context.migrate(save);
      if (migrated.saveSchemaVersion !== context.schema) {
        throw new Error(`Save migration returned schema ${migrated.saveSchemaVersion}, expected ${context.schema}`);
      }
      const committed = await this.putPortable(
        options,
        slotId,
        { ...migrated, reason: 'migration' },
        revision,
        record.id,
      );
      return {
        status: 'needs_migration',
        save: { saveSchemaVersion: committed.saveSchemaVersion, data: committed.data as S },
        revision: committed.baseRevision,
      };
    }
    return {
      status: saveSchemaVersion > context.schema ? 'incompatible_after_rollback' : 'unsupported_old',
      olderCompatible: [],
    };
  }

  async lease(takeover = false): Promise<{ expiresAt: string; previousHolder?: string }> {
    if (this.disposed) throw new Error('save client closed');
    const { options, fetcher } = this.cloud;
    if (this.heartbeatTimer === undefined) {
      this.heartbeatTimer = setInterval(() => {
        if (this.heartbeatRunning) return;
        this.heartbeatRunning = true;
        void this.heartbeat()
          .catch(() => undefined)
          .finally(() => {
            this.heartbeatRunning = false;
          });
      }, 15_000);
    }
    const { response, result } = await this.withDeadline(async (signal) => {
      const response = await fetcher(`${options.baseUrl}${savesPath(options.gameId)}/lease`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-save-user': options.userId },
        body: JSON.stringify({ deviceId: options.deviceId, tabId: options.tabId, takeover }),
        signal,
      });
      return {
        response,
        // A refusal is read too: an unread body leaves the request open in Chromium.
        result: response.ok
          ? ((await response.json()) as { expiresAt: string; previousHolder?: string })
          : void (await response.arrayBuffer()),
      };
    });
    this.heard(response.status);
    if (!response.ok) throw new Error(`play lease failed with ${response.status}`);
    this.signedOutAt = undefined;
    if (this.disposed || this.suspended) return result!;
    for (const [slotId, state] of this.states) if (state === 'read_only') this.transition(slotId, 'idle');
    await this.drain(true);
    return result!;
  }
  private async heartbeat(): Promise<void> {
    if (this.disposed || this.suspended || this.waitsForSignIn()) return;
    const response = await this.withDeadline(async (signal) => {
      const response = await this.cloud.fetcher(
        `${this.cloud.options.baseUrl}${savesPath(this.cloud.options.gameId)}/lease/heartbeat`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-save-user': this.cloud.options.userId },
          body: JSON.stringify({ deviceId: this.cloud.options.deviceId, tabId: this.cloud.options.tabId }),
          signal,
        },
      );
      // Unread, the body keeps the request open in Chromium, and the page never reaches network idle.
      await response.arrayBuffer();
      return response;
    });
    this.heard(response.status);
    const holds = response.ok && !this.signedOut;
    if (!holds && response.status !== 401 && !this.disposed && !this.suspended) await this.lease(false);
  }

  /** Pause background sync without losing the baseline of the live game. */
  suspend(): void {
    if (!this.hosted || this.suspended || this.disposed) return;
    this.suspended = true;
    for (const request of this.activeRequests) request.abort();
    this.hosted.onlineTarget.removeEventListener('online', this.onOnline);
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    if (this.heartbeatTimer !== undefined) clearInterval(this.heartbeatTimer);
    this.retryTimer = this.heartbeatTimer = undefined;
    this.retryAt = Infinity;
  }
  resume(): void {
    if (!this.hosted || !this.suspended || this.disposed) return;
    this.suspended = false;
    this.hosted.onlineTarget.addEventListener('online', this.onOnline);
  }
  dispose(): void {
    if (this.disposed) return;
    this.suspend();
    this.disposed = true;
    if (this.settings.mode === 'local') {
      this.settings.store.close?.();
      return;
    }
    void Promise.allSettled([this.operation, this.enqueueOperation, ...this.localWrites]).then(() =>
      this.cloud.options.outbox.close(),
    );
  }
}

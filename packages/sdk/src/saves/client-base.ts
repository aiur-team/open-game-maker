import { isImportedSave, isSaveBytes, sameImportedSaveCompatibility, unpackImportedSave } from '@ogm/contracts/browser';

import type { OutboxEntry, SaveSlotId } from './outbox.js';
import type { SaveState } from './machine.js';
import { gzipJson } from './codec.js';
import type { PortableSaveRecord } from './local-store.js';
import type {
  CloudSaveOptions,
  LocalSaveOptions,
  PutOptions,
  PutResult,
  SaveClientOptions,
  SaveInput,
} from './client-types.js';

const KEEPALIVE_LIMIT = 60 * 1024;

/** Signed out, the server is asked again on a return to the game or the network, and this often otherwise. */
const SIGNED_OUT_RETRY_MS = 10 * 60_000;

export abstract class SaveClientBase<S> {
  protected readonly states = new Map<SaveSlotId, SaveState>();
  protected readonly heads = new Map<SaveSlotId, number>();
  protected readonly conflictHeads = new Map<SaveSlotId, number>();
  protected readonly blockedEntries = new Map<SaveSlotId, string>();
  protected readonly restoredKeys = new Map<SaveSlotId, string>();
  protected readonly lineageKeys = new Map<SaveSlotId, Set<string>>();
  protected readonly keptRevisions = new Map<SaveSlotId, number>();
  /** Kept revisions the server has not yet confirmed it keeps. */
  protected readonly keepRequests = new Map<SaveSlotId, number>();
  protected readonly hosted?: {
    options: CloudSaveOptions;
    writerId: string;
    fetcher: typeof globalThis.fetch;
    onlineTarget: EventTarget;
    encode: (value: unknown) => Promise<Uint8Array>;
  };
  protected draining: Promise<void> | undefined;
  protected operation: Promise<void> = Promise.resolve();
  protected enqueueOperation: Promise<void> = Promise.resolve();
  protected readonly localWrites = new Set<Promise<unknown>>();
  protected readonly sending = new Set<string>();
  protected readonly activeRequests = new Set<AbortController>();
  protected drainAgain = false;
  protected retryTimer: ReturnType<typeof setTimeout> | undefined;
  protected retryAt = Infinity;
  protected heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  protected heartbeatRunning = false;
  protected disposed = false;
  protected suspended = false;
  protected lastCreatedAt = 0;

  /** When the server last said that nobody is signed in; unset while somebody is. */
  protected signedOutAt?: number;
  protected readonly onOnline = () => {
    if (this.signedOut) void this.lease().catch(() => undefined);
    else this.requestDrain();
  };

  /** Nobody is signed in: saves wait on this device until a `lease` succeeds. */
  get signedOut(): boolean {
    return this.signedOutAt !== undefined;
  }

  protected heard(status: number): void {
    if (status !== 401) return;
    const news = !this.signedOut;
    this.signedOutAt = this.now();
    if (news) this.cloud.options.onSignedOut?.();
  }

  protected waitsForSignIn(): boolean {
    return this.signedOutAt !== undefined && this.now() - this.signedOutAt < SIGNED_OUT_RETRY_MS;
  }

  constructor(protected readonly settings: SaveClientOptions) {
    if (settings.mode === 'local') return;
    this.hosted = {
      options: settings,
      writerId: crypto.randomUUID(),
      fetcher: settings.fetch ?? globalThis.fetch.bind(globalThis),
      onlineTarget: settings.onlineTarget ?? window,
      encode: settings.encode ?? gzipJson,
    };
    this.hosted.onlineTarget.addEventListener('online', this.onOnline);
  }

  protected get cloud() {
    if (!this.hosted) throw new Error('Cloud saves are unavailable in local mode');
    return this.hosted;
  }

  protected now(): number {
    return this.settings.now?.() ?? Date.now();
  }

  protected scope() {
    return {
      userId: this.cloud.options.userId,
      gameId: this.cloud.options.gameId,
      branchId: this.cloud.options.branchId,
    };
  }

  protected createdAt(): number {
    this.lastCreatedAt = Math.max(this.now(), this.lastCreatedAt + 1);
    return this.lastCreatedAt;
  }

  protected nextSequence(): number {
    // Tabs share a device; a random safe integer avoids racing a shared localStorage counter.
    const [high, low] = crypto.getRandomValues(new Uint32Array(2));
    return (high! & 0x1fffff) * 2 ** 32 + low!;
  }

  protected transition(slotId: SaveSlotId, state: SaveState): void {
    if (state !== 'read_only' && state !== 'quota' && state !== 'invalid') this.blockedEntries.delete(slotId);
    if (this.states.get(slotId) === state) return;
    this.states.set(slotId, state);
    this.hosted?.options.onState?.(slotId, state);
  }

  state(slotId: SaveSlotId): SaveState {
    return this.states.get(slotId) ?? 'idle';
  }

  /** Establish a baseline after the player has confirmed that a slot is empty. */
  adoptEmpty(slotId: SaveSlotId): void {
    if (!this.heads.has(slotId)) this.heads.set(slotId, 0);
  }

  /** Confirm a successfully hydrated revision before using it as the next write baseline. */
  adoptRevision(slotId: SaveSlotId, revision: number): void {
    if (!Number.isSafeInteger(revision) || revision <= 0) throw new Error('invalid save revision');
    this.heads.set(slotId, revision);
    this.restoredKeys.delete(slotId);
    this.lineageKeys.delete(slotId);
  }

  /** Saves of this slot name this revision until one is stored, and the server is asked to keep it (#4302, #4326). */
  protected remember(slotId: SaveSlotId, revision: number | undefined): void {
    if (revision === undefined || revision <= 0) return;
    this.keptRevisions.set(slotId, revision);
    this.keepRequests.set(slotId, revision);
  }

  /** The revision a waiting save names only to keep it: an unreadable save the player started over from. */
  protected static kept(headers: Record<string, string> | undefined): number | undefined {
    return headers?.['x-save-reason'] === 'migration'
      ? undefined
      : Number(headers?.['x-save-migrated-from']) || undefined;
  }

  /** An unversioned recovery must conflict with any existing cloud head. */
  protectUnversioned(slotId: SaveSlotId): void {
    this.heads.set(slotId, 0);
    this.restoredKeys.delete(slotId);
    this.lineageKeys.delete(slotId);
  }

  protected lineage(slotId: SaveSlotId): Set<string> {
    let keys = this.lineageKeys.get(slotId);
    if (!keys) {
      keys = new Set();
      this.lineageKeys.set(slotId, keys);
    }
    return keys;
  }

  async start(): Promise<void> {
    if (this.settings.mode === 'local' || this.disposed) return;
    for (const copy of await this.cloud.options.outbox.localCopies(this.scope())) {
      if (
        copy.kind === undefined &&
        copy.userId === this.cloud.options.userId &&
        copy.gameId === this.cloud.options.gameId &&
        copy.headers?.['x-save-branch'] === this.cloud.options.branchId
      ) {
        this.transition(copy.slotId, 'conflict');
        this.remember(copy.slotId, SaveClientBase.kept(copy.headers));
      }
    }
    // A save refused or left waiting last time still has a revision to keep; later saves name it too.
    for (const entry of await this.cloud.options.outbox.pending(this.scope()))
      this.remember(entry.slotId, SaveClientBase.kept(entry.headers));
    await this.drain(true);
  }

  protected exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.operation.then(work);
    this.operation = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  protected enqueueExclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.enqueueOperation.then(work);
    this.enqueueOperation = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  put(slotId: SaveSlotId, save: SaveInput<S>, options: PutOptions = {}): Promise<PutResult> {
    if (this.disposed) return Promise.reject(new Error('save client closed'));
    if (this.settings.mode === 'local') {
      return this.putPortable(this.settings, slotId, save, options.ifMatch).then(({ baseRevision }) => ({
        state: 'saved_local',
        revision: baseRevision,
      }));
    }
    // Register the write before any async encoding so disposal cannot close its database early.
    const local = this.enqueueExclusive(() => this.enqueueSave(slotId, save, options));
    this.localWrites.add(local);
    void local.then(
      () => this.localWrites.delete(local),
      () => this.localWrites.delete(local),
    );
    return local.then(async ({ entry, prior, blocked }) => {
      if (blocked) return blocked;
      if (options.durableOnly) {
        if (options.hidden && entry.body.byteLength > KEEPALIVE_LIMIT) this.scheduleRetry(1_000);
        else this.requestDrain();
        return { state: 'saved_local' };
      }
      if (prior || (options.hidden && entry.body.byteLength > KEEPALIVE_LIMIT)) {
        this.transition(slotId, 'queued');
        this.scheduleRetry(1_000);
        return { state: 'queued' };
      }
      return this.exclusive(async () => {
        const pending = await this.cloud.options.outbox.getPending(entry.key);
        if (!pending) {
          const cached = (await this.cloud.options.outbox.localCopies(this.scope())).find(
            (copy) =>
              copy.kind === 'cache' &&
              copy.slotId === slotId &&
              copy.headers['idempotency-key'] === entry.headers['idempotency-key'],
          );
          const revision = Number(cached?.headers['if-match']);
          if (Number.isSafeInteger(revision) && revision > 0) {
            this.heads.set(slotId, revision);
            return { state: 'saved_cloud', revision };
          }
          return { state: 'saved_local' };
        }
        await this.sendKeeps();
        return this.sendEntry(pending);
      });
    });
  }

  protected async enqueueSave(
    slotId: SaveSlotId,
    save: SaveInput<S>,
    options: PutOptions,
  ): Promise<{
    entry: OutboxEntry;
    prior: boolean;
    blocked?: PutResult;
  }> {
    if (!['conflict', 'read_only', 'quota', 'invalid'].includes(this.state(slotId)))
      this.transition(slotId, 'pending_local');
    const sequence = this.nextSequence();
    if (isSaveBytes(save.data)) {
      if (!isImportedSave(save.data)) throw new Error('invalid imported save');
      const imported = await unpackImportedSave(save.data);
      if (imported.saveSchemaVersion !== save.saveSchemaVersion) throw new Error('save schema mismatch');
      if (
        options.expectedCompatibility &&
        !sameImportedSaveCompatibility(imported.compatibility, options.expectedCompatibility)
      )
        throw new Error('imported save incompatible');
    }
    const body = await this.cloud.encode({
      saveSchemaVersion: save.saveSchemaVersion,
      data: save.data,
      thumbnail: save.thumbnail,
    });
    const knownHead = this.heads.get(slotId);
    const ifMatch = options.advanceOwnHead && knownHead !== undefined ? knownHead : (options.ifMatch ?? knownHead ?? 0);
    const headers: Record<string, string> = {
      'content-type': 'application/octet-stream',
      'content-encoding': 'gzip',
      'if-match': String(ifMatch),
      'idempotency-key': `${this.cloud.options.deviceId}:${sequence}`,
      'x-save-user': this.cloud.options.userId,
      'x-save-schema': String(save.saveSchemaVersion),
      'x-save-branch': this.cloud.options.branchId,
      'x-save-build': this.cloud.options.buildId,
      'x-save-reason': save.reason,
    };
    if (isSaveBytes(save.data)) headers['x-save-format'] = 'ogm-imported-v1';
    const releaseId = options.releaseId ?? this.cloud.options.releaseId;
    if (releaseId) headers['x-save-release'] = releaseId;
    if (save.label) headers['x-save-label'] = save.label;
    const migratedFrom = options.migratedFromRevision ?? (options.advanceOwnHead ? knownHead : undefined);
    if (save.reason === 'migration' && migratedFrom !== undefined && migratedFrom > 0)
      headers['x-save-migrated-from'] = String(migratedFrom);
    else if (this.keptRevisions.has(slotId)) headers['x-save-migrated-from'] = String(this.keptRevisions.get(slotId));
    const entry: OutboxEntry = {
      key: JSON.stringify([
        this.cloud.options.userId,
        this.cloud.options.gameId,
        this.cloud.options.deviceId,
        sequence,
      ]),
      userId: this.cloud.options.userId,
      branchId: this.cloud.options.branchId,
      tabId: this.cloud.options.tabId,
      writerId: this.cloud.writerId,
      gameId: this.cloud.options.gameId,
      slotId,
      headers,
      body,
      ...(save.reason === 'migration' && options.migratedFromRevision !== undefined
        ? { migrationSourceFixed: true }
        : {}),
      hidden: options.hidden,
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.createdAt(),
    };
    const lineage = this.lineage(slotId);
    const queued = await this.cloud.options.outbox.queue(
      entry,
      this.scope(),
      this.restoredKeys.get(slotId),
      lineage,
      this.sending,
      options.advanceOwnHead === true || options.ifMatch === undefined,
    );
    this.lastCreatedAt = Math.max(this.lastCreatedAt, entry.createdAt);
    if (queued.acknowledgedRevision !== undefined && this.heads.get(slotId) === knownHead)
      this.heads.set(slotId, queued.acknowledgedRevision);
    if (queued.replacedKey) lineage.delete(queued.replacedKey);
    lineage.add(entry.key);
    this.restoredKeys.set(slotId, entry.key);
    const blockedKey = this.blockedEntries.get(slotId);
    if (blockedKey && !(await this.cloud.options.outbox.getPending(blockedKey))) this.transition(slotId, 'idle');
    const state = this.state(slotId);
    let blocked: PutResult | undefined;
    if (state === 'conflict') blocked = { state: 'conflict', headRevision: this.conflictHeads.get(slotId) ?? 0 };
    else if (state === 'read_only') blocked = { state: 'read_only', heldBy: null };
    else if (state === 'quota' || state === 'invalid') blocked = { state };
    if (!blocked) this.transition(slotId, 'saved_local');
    return { entry, prior: queued.prior, ...(blocked ? { blocked } : {}) };
  }

  protected abstract requestDrain(): void;
  protected abstract scheduleRetry(delay: number): void;
  protected abstract sendEntry(entry: OutboxEntry): Promise<PutResult>;
  protected abstract sendKeeps(): Promise<void>;
  protected abstract putPortable(
    options: LocalSaveOptions,
    slotId: SaveSlotId,
    save: SaveInput<S>,
    initialBaseRevision?: number,
    migrateRecordId?: string,
  ): Promise<PortableSaveRecord>;
  abstract drain(force?: boolean): Promise<void>;
  abstract lease(takeover?: boolean): Promise<unknown>;
}

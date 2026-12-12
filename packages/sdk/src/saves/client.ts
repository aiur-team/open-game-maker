import {
  IMPORTED_SAVE_MAX_BYTES,
  isImportedSave,
  isSaveBytes,
  sameImportedSaveCompatibility,
  savesPath,
  unpackImportedSave,
  type ImportedSaveCompatibility,
  type SaveData,
  type SaveRevision,
} from '@ogm/contracts/browser';

import { cachedSaveKey, Outbox, type LocalSaveCopy, type OutboxEntry, type SaveSlotId } from './outbox.js';
import type { SaveState } from './machine.js';
import { decodeJson, gzipJson, sameSave } from './codec.js';
import { withSaveDeadline } from './deadline.js';

const KEEPALIVE_LIMIT = 60 * 1024;
const MAX_RETRY_MS = 60_000;
const LEASE_RETRY_MS = 15_000;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_LOCAL_JSON_BYTES = 64 * 1024 * 1024;

export type SaveInput<S> = SaveData<S> & {
  reason: SaveRevision['reason'];
  label?: string;
};

export type PutResult =
  | { state: 'saved_local' }
  | { state: 'saved_cloud'; revision: number }
  | { state: 'conflict'; headRevision: number }
  | { state: 'read_only'; heldBy: string | null }
  | { state: 'quota' | 'invalid' }
  | { state: 'queued' };

type PutOptions = {
  hidden?: boolean;
  ifMatch?: number;
  migratedFromRevision?: number;
  expectedCompatibility?: ImportedSaveCompatibility;
  /** Return after IndexedDB commits; upload and retries continue in the background. */
  durableOnly?: boolean;
  /** Follow revisions acknowledged from this client when the player's slot list is stale. */
  advanceOwnHead?: boolean;
};

type ListedSlot = {
  slotId: SaveSlotId;
  headRevision: number;
  status: 'ok' | 'needs_migration' | 'unsupported_old' | 'incompatible_after_rollback';
  olderCompatible: number[];
};

export type LoadResult<S> =
  | { status: 'empty' }
  | { status: 'ok'; save: SaveData<S>; revision: number }
  | { status: 'needs_migration'; save: SaveData<S>; revision: number }
  | { status: 'unsupported_old' | 'incompatible_after_rollback'; olderCompatible: number[] };

export class SaveClient<S> {
  private readonly states = new Map<SaveSlotId, SaveState>();
  private readonly heads = new Map<SaveSlotId, number>();
  private readonly conflictHeads = new Map<SaveSlotId, number>();
  private readonly blockedEntries = new Map<SaveSlotId, string>();
  private readonly restoredKeys = new Map<SaveSlotId, string>();
  private readonly lineageKeys = new Map<SaveSlotId, Set<string>>();
  private readonly writerId = crypto.randomUUID();
  private readonly fetcher: typeof globalThis.fetch;
  private readonly onlineTarget: EventTarget;
  private readonly encode: (value: unknown) => Promise<Uint8Array>;
  private draining: Promise<void> | undefined;
  private operation: Promise<void> = Promise.resolve();
  private enqueueOperation: Promise<void> = Promise.resolve();
  private readonly localWrites = new Set<Promise<unknown>>();
  private readonly sending = new Set<string>();
  private readonly activeRequests = new Set<AbortController>();
  private drainAgain = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryAt = Infinity;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private heartbeatRunning = false;
  private disposed = false;
  private suspended = false;
  private lastCreatedAt = 0;

  constructor(
    private readonly options: {
      baseUrl: string;
      userId: string;
      gameId: string;
      deviceId: string;
      tabId: string;
      branchId: string;
      buildId: string;
      releaseId?: string;
      outbox: Outbox;
      fetch?: typeof globalThis.fetch;
      onlineTarget?: EventTarget;
      encode?: (value: unknown) => Promise<Uint8Array>;
      now?: () => number;
      onState?: (slotId: SaveSlotId, state: SaveState) => void;
      requestTimeoutMs?: number;
      leaseRetryMs?: number;
    },
  ) {
    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.onlineTarget = options.onlineTarget ?? window;
    this.encode = options.encode ?? gzipJson;
    this.onlineTarget.addEventListener('online', this.onOnline);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private scope() {
    return { userId: this.options.userId, gameId: this.options.gameId, branchId: this.options.branchId };
  }

  private createdAt(): number {
    this.lastCreatedAt = Math.max(this.now(), this.lastCreatedAt + 1);
    return this.lastCreatedAt;
  }

  private nextSequence(): number {
    // Tabs share a device; a random safe integer avoids racing a shared localStorage counter.
    const [high, low] = crypto.getRandomValues(new Uint32Array(2));
    return (high! & 0x1fffff) * 2 ** 32 + low!;
  }

  private transition(slotId: SaveSlotId, state: SaveState): void {
    if (state !== 'read_only' && state !== 'quota' && state !== 'invalid') this.blockedEntries.delete(slotId);
    if (this.states.get(slotId) === state) return;
    this.states.set(slotId, state);
    this.options.onState?.(slotId, state);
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

  /** An unversioned recovery must conflict with any existing cloud head. */
  protectUnversioned(slotId: SaveSlotId): void {
    this.heads.set(slotId, 0);
    this.restoredKeys.delete(slotId);
    this.lineageKeys.delete(slotId);
  }

  private lineage(slotId: SaveSlotId): Set<string> {
    let keys = this.lineageKeys.get(slotId);
    if (!keys) {
      keys = new Set();
      this.lineageKeys.set(slotId, keys);
    }
    return keys;
  }

  async start(): Promise<void> {
    for (const copy of await this.options.outbox.localCopies(this.scope())) {
      if (
        copy.kind !== 'cache' &&
        copy.userId === this.options.userId &&
        copy.gameId === this.options.gameId &&
        copy.headers?.['x-save-branch'] === this.options.branchId
      )
        this.transition(copy.slotId, 'conflict');
    }
    await this.drain(true);
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.operation.then(work);
    this.operation = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private enqueueExclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.enqueueOperation.then(work);
    this.enqueueOperation = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  put(slotId: SaveSlotId, save: SaveInput<S>, options: PutOptions = {}): Promise<PutResult> {
    if (this.disposed) return Promise.reject(new Error('save client closed'));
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
        const pending = await this.options.outbox.getPending(entry.key);
        if (!pending) {
          const cached = (await this.options.outbox.localCopies(this.scope())).find(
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
        return this.sendEntry(pending);
      });
    });
  }

  private async enqueueSave(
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
    const body = await this.encode({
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
      'idempotency-key': `${this.options.deviceId}:${sequence}`,
      'x-save-user': this.options.userId,
      'x-save-schema': String(save.saveSchemaVersion),
      'x-save-branch': this.options.branchId,
      'x-save-build': this.options.buildId,
      'x-save-reason': save.reason,
    };
    if (isSaveBytes(save.data)) headers['x-save-format'] = 'ogm-imported-v1';
    if (this.options.releaseId) headers['x-save-release'] = this.options.releaseId;
    if (save.label) headers['x-save-label'] = save.label;
    const migratedFrom = options.advanceOwnHead && knownHead !== undefined ? knownHead : options.migratedFromRevision;
    if (save.reason === 'migration' && migratedFrom !== undefined && migratedFrom > 0)
      headers['x-save-migrated-from'] = String(migratedFrom);
    const entry: OutboxEntry = {
      key: JSON.stringify([this.options.userId, this.options.gameId, this.options.deviceId, sequence]),
      userId: this.options.userId,
      branchId: this.options.branchId,
      tabId: this.options.tabId,
      writerId: this.writerId,
      gameId: this.options.gameId,
      slotId,
      headers,
      body,
      hidden: options.hidden,
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.createdAt(),
    };
    const lineage = this.lineage(slotId);
    const queued = await this.options.outbox.queue(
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
    if (blockedKey && !(await this.options.outbox.getPending(blockedKey))) this.transition(slotId, 'idle');
    const state = this.state(slotId);
    let blocked: PutResult | undefined;
    if (state === 'conflict') blocked = { state: 'conflict', headRevision: this.conflictHeads.get(slotId) ?? 0 };
    else if (state === 'read_only') blocked = { state: 'read_only', heldBy: null };
    else if (state === 'quota' || state === 'invalid') blocked = { state };
    if (!blocked) this.transition(slotId, 'saved_local');
    return { entry, prior: queued.prior, ...(blocked ? { blocked } : {}) };
  }

  private requestDrain(): void {
    if (this.disposed || this.suspended) return;
    if (this.draining) {
      this.drainAgain = true;
      return;
    }
    void this.drain(true).catch(() => undefined);
  }

  private readonly onOnline = () => this.requestDrain();
  private scheduleRetry(delay: number): void {
    if (this.disposed || this.suspended) return;
    const at = this.now() + delay;
    if (this.retryTimer !== undefined && this.retryAt <= at) return;
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryAt = at;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.retryAt = Infinity;
      void this.drain();
    }, delay);
  }
  private async withDeadline<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return withSaveDeadline(work, this.options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS, this.activeRequests);
  }

  private async upload(entry: OutboxEntry, body: ArrayBuffer): Promise<{ response: Response; result: unknown }> {
    return this.withDeadline((signal) =>
      this.fetcher(`${this.options.baseUrl}${savesPath(entry.gameId, entry.slotId)}`, {
        method: 'PUT',
        headers: entry.headers,
        body,
        signal,
        keepalive: entry.hidden === true && entry.body.byteLength <= KEEPALIVE_LIMIT,
      }).then(async (response) => ({
        response,
        result: response.ok || response.status === 409 || response.status === 423 ? await response.json() : undefined,
      })),
    );
  }

  private async sendEntry(entry: OutboxEntry): Promise<PutResult> {
    if (this.suspended || this.disposed) return { state: 'queued' };
    this.sending.add(entry.key);
    try {
      return await this.sendEntryOnce(entry);
    } finally {
      this.sending.delete(entry.key);
    }
  }

  private async sendEntryOnce(entry: OutboxEntry): Promise<PutResult> {
    try {
      const body = entry.body.buffer.slice(
        entry.body.byteOffset,
        entry.body.byteOffset + entry.body.byteLength,
      ) as ArrayBuffer;
      const { response, result: payload } = await this.upload(entry, body);
      if (response.ok) {
        const result = payload as { revision: number };
        await this.enqueueExclusive(async () => {
          await this.options.outbox.acknowledge(entry, result.revision);
          if (this.lineage(entry.slotId).has(entry.key)) {
            this.heads.set(entry.slotId, result.revision);
          }
          this.transition(entry.slotId, 'saved_cloud');
          this.lineage(entry.slotId).delete(entry.key);
        });
        return { state: 'saved_cloud', revision: result.revision };
      }
      if (response.status === 409) {
        const result = payload as { headRevision: number };
        const recorded = await this.enqueueExclusive(async () => {
          if (
            !(await this.options.outbox.recordConflict(entry.key, {
              key: `${entry.key}:conflict`,
              userId: entry.userId,
              branchId: this.options.branchId,
              headers: entry.headers,
              gameId: entry.gameId,
              slotId: entry.slotId,
              label: `Copy from ${this.options.deviceId}`,
              body: entry.body,
              createdAt: entry.createdAt,
            }))
          )
            return false;
          this.conflictHeads.set(entry.slotId, result.headRevision);
          this.transition(entry.slotId, 'conflict');
          return true;
        });
        if (recorded) return { state: 'conflict', headRevision: result.headRevision };
        this.requestDrain();
        return { state: 'queued' };
      }
      if (response.status === 423) {
        const result = payload as { heldBy: string | null };
        const delay = this.options.leaseRetryMs ?? LEASE_RETRY_MS;
        if (!(await this.options.outbox.reschedule(entry.key, this.now() + delay))) return { state: 'queued' };
        this.blockedEntries.set(entry.slotId, entry.key);
        this.scheduleRetry(delay);
        this.transition(entry.slotId, 'read_only');
        return { state: 'read_only', heldBy: result.heldBy };
      }
      if (response.status === 413 || response.status === 422) {
        if (!(await this.options.outbox.getPending(entry.key))) return { state: 'queued' };
        this.blockedEntries.set(entry.slotId, entry.key);
        const state = response.status === 413 ? 'quota' : 'invalid';
        this.transition(entry.slotId, state);
        return { state };
      }
      if (response.status === 401 || response.status === 403) {
        if (!(await this.options.outbox.getPending(entry.key))) return { state: 'queued' };
        this.blockedEntries.set(entry.slotId, entry.key);
        this.transition(entry.slotId, 'read_only');
        return { state: 'read_only', heldBy: null };
      }
    } catch {
      // The entry stays durable and is retried below.
    }

    const attempts = entry.attempts + 1;
    const delay = Math.min(1_000 * 2 ** (attempts - 1), MAX_RETRY_MS);
    if (!(await this.options.outbox.reschedule(entry.key, this.now() + delay, true))) return { state: 'queued' };
    this.transition(entry.slotId, 'queued');
    this.scheduleRetry(delay);
    return { state: 'queued' };
  }

  async drain(force = false): Promise<void> {
    if (this.suspended || this.disposed) return;
    if (this.draining) return this.draining;
    this.draining = this.exclusive(async () => {
      const blocked = new Set<SaveSlotId>();
      for (const queued of await this.options.outbox.pending(this.scope())) {
        if (this.suspended || this.disposed) break;
        const entry = await this.options.outbox.getPending(queued.key);
        if (this.suspended || this.disposed) break;
        if (!entry) continue;
        const blockedKey = this.blockedEntries.get(entry.slotId);
        if (blockedKey && !(await this.options.outbox.getPending(blockedKey))) this.transition(entry.slotId, 'idle');
        if (this.suspended || this.disposed) break;
        // Old, unscoped entries cannot be safely attributed to the signed-in account.
        if (
          entry.userId !== this.options.userId ||
          entry.gameId !== this.options.gameId ||
          entry.headers['x-save-branch'] !== this.options.branchId ||
          entry.headers['x-save-user'] !== this.options.userId
        )
          continue;
        if (blocked.has(entry.slotId) || ['conflict', 'quota', 'invalid'].includes(this.state(entry.slotId))) continue;
        if (!force && entry.nextAttemptAt > this.now()) {
          blocked.add(entry.slotId);
          this.scheduleRetry(entry.nextAttemptAt - this.now());
          continue;
        }
        const result = await this.sendEntry(entry);
        if (result.state !== 'saved_cloud') blocked.add(entry.slotId);
      }
    });
    try {
      await this.draining;
    } finally {
      this.draining = undefined;
      if (this.drainAgain && !this.disposed) {
        this.drainAgain = false;
        this.requestDrain();
      }
    }
  }

  /** The newest unsynced local copy for this account and game, including a preserved conflict. */
  async loadLocal(
    slotId: SaveSlotId,
    copyKey?: string,
    adopt = false,
  ): Promise<{ state: 'queued' | 'conflict' | 'cached'; save: SaveData<S>; headRevision: number } | undefined> {
    const previousHead = this.heads.get(slotId);
    const [pending, copies] = await Promise.all([
      this.options.outbox.pending(this.scope()),
      this.options.outbox.localCopies(this.scope()),
    ]);
    return this.localFrom(slotId, copyKey, pending, copies, adopt, previousHead);
  }

  /** Confirm only the exact local snapshot that the game successfully restored. */
  async confirmLocal(slotId: SaveSlotId, expected: SaveData<S>): Promise<void> {
    const previousHead = this.heads.get(slotId);
    const [pending, copies] = await Promise.all([
      this.options.outbox.pending(this.scope()),
      this.options.outbox.localCopies(this.scope()),
    ]);
    const result = await this.localFrom(slotId, undefined, pending, copies, true, previousHead, expected);
    if (!result) throw new Error('local save changed during restore');
  }

  /** Read each slot from one scoped outbox scan. */
  async loadLocalSlots(): Promise<
    Array<{ slotId: SaveSlotId; state: 'queued' | 'conflict' | 'cached'; save: SaveData<S>; headRevision: number }>
  > {
    const [pending, copies] = await Promise.all([
      this.options.outbox.pending(this.scope()),
      this.options.outbox.localCopies(this.scope()),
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
        entry.userId === this.options.userId &&
        entry.gameId === this.options.gameId &&
        entry.slotId === slotId &&
        entry.headers['x-save-user'] === this.options.userId &&
        entry.headers['x-save-branch'] === this.options.branchId,
    );
    const copies = allCopies.filter(
      (copy) =>
        copy.userId === this.options.userId &&
        copy.gameId === this.options.gameId &&
        copy.slotId === slotId &&
        copy.headers?.['x-save-user'] === this.options.userId &&
        copy.headers?.['x-save-branch'] === this.options.branchId,
    );
    const conflicts = copies.filter((copy) => copy.kind !== 'cache');
    const selected = copyKey === undefined ? conflicts : conflicts.filter((copy) => copy.key === copyKey);
    if (copyKey !== undefined && selected.length === 0) throw new Error('local copy not found');
    const items = [
      ...(copyKey === undefined ? pending : []).map((entry) => ({ ...entry, state: 'queued' as const })),
      ...selected.map((copy) => ({ ...copy, state: 'conflict' as const })),
    ].sort((a, b) => a.createdAt - b.createdAt);
    const latest = items.at(-1) ?? (copyKey === undefined ? copies.find((copy) => copy.kind === 'cache') : undefined);
    if (!latest) return undefined;
    const reader = new Response(new Uint8Array(latest.body).buffer)
      .body!.pipeThrough(new DecompressionStream('gzip'))
      .getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      const maximum =
        latest.headers['x-save-format'] === 'ogm-imported-v1' ? IMPORTED_SAVE_MAX_BYTES : MAX_LOCAL_JSON_BYTES;
      if (length > maximum) {
        await reader.cancel();
        throw new Error('local save too large');
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    let save: SaveData<S>;
    if (latest.headers['x-save-format'] === 'ogm-imported-v1') {
      const bundle = await unpackImportedSave(bytes);
      if (String(bundle.saveSchemaVersion) !== latest.headers['x-save-schema']) throw new Error('save schema mismatch');
      save = { saveSchemaVersion: bundle.saveSchemaVersion, data: bytes as S };
    } else {
      save = decodeJson<S>(bytes);
      if (!Number.isSafeInteger(save.saveSchemaVersion) || save.saveSchemaVersion < 0 || !('data' in save))
        throw new Error('invalid local save');
    }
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
      state: conflicts.length ? 'conflict' : 'kind' in latest && latest.kind === 'cache' ? 'cached' : 'queued',
      save,
      headRevision,
    };
  }

  /** Remember an already validated cloud save for an offline launch. */
  async cacheCloud(slotId: SaveSlotId, save: SaveData<S>, revision: number): Promise<void> {
    const body = await this.encode(save);
    const headers: Record<string, string> = {
      'x-save-user': this.options.userId,
      'x-save-branch': this.options.branchId,
      'x-save-schema': String(save.saveSchemaVersion),
      'if-match': String(revision),
    };
    if (isSaveBytes(save.data)) headers['x-save-format'] = 'ogm-imported-v1';
    await this.options.outbox.cacheSnapshot({
      key: cachedSaveKey(this.scope(), slotId),
      ...this.scope(),
      slotId,
      kind: 'cache',
      label: '',
      body,
      headers,
      createdAt: this.createdAt(),
    });
    this.heads.set(slotId, revision);
    this.restoredKeys.delete(slotId);
    this.lineageKeys.delete(slotId);
  }

  /** Enumerate preserved conflict files only within this account, game, and branch. */
  async conflictCopies(slotId: SaveSlotId): Promise<Array<{ key: string; label: string; createdAt: number }>> {
    return (await this.options.outbox.localCopies(this.scope()))
      .filter(
        (copy) =>
          copy.kind !== 'cache' &&
          copy.userId === this.options.userId &&
          copy.gameId === this.options.gameId &&
          copy.slotId === slotId &&
          copy.headers?.['x-save-user'] === this.options.userId &&
          copy.headers?.['x-save-branch'] === this.options.branchId,
      )
      .map(({ key, label, createdAt }) => ({ key, label, createdAt }));
  }

  /** An explicit discard leaves the cloud head intact. Export the selected copy with `loadLocal(slot, key)` first. */
  async discardConflict(key: string): Promise<void> {
    const copy = (await this.options.outbox.localCopies(this.scope())).find((entry) => entry.key === key);
    if (
      !copy ||
      copy.kind === 'cache' ||
      copy.userId !== this.options.userId ||
      copy.gameId !== this.options.gameId ||
      copy.headers?.['x-save-user'] !== this.options.userId ||
      copy.headers?.['x-save-branch'] !== this.options.branchId
    )
      throw new Error('local copy not found');
    await this.options.outbox.removeLocalCopy(key);
    if ((await this.conflictCopies(copy.slotId)).length === 0) this.transition(copy.slotId, 'idle');
  }

  /** Retry after storage or access has been corrected; conflicts require an explicit choice. */
  async retry(slotId: SaveSlotId): Promise<void> {
    if (this.state(slotId) !== 'conflict') this.transition(slotId, 'idle');
    await this.drain(true);
  }

  /** Read a retained revision without changing the head or authorizing an overwrite. */
  async loadRevision(slotId: SaveSlotId, revision: number): Promise<SaveData<S>> {
    if (!Number.isSafeInteger(revision) || revision <= 0) throw new Error('invalid save revision');
    const { response, bytes } = await this.withDeadline(async (signal) => {
      const response = await this.fetcher(
        `${this.options.baseUrl}${savesPath(this.options.gameId, slotId)}?revision=${revision}`,
        { headers: { 'x-save-user': this.options.userId, 'x-save-branch': this.options.branchId }, signal },
      );
      if (!response.ok) throw new Error(`save load failed with ${response.status}`);
      return { response, bytes: new Uint8Array(await response.arrayBuffer()) };
    });
    if (response.headers.get('x-save-format') !== 'ogm-imported-v1') return decodeJson<S>(bytes);
    const bundle = await unpackImportedSave(bytes);
    if (String(bundle.saveSchemaVersion) !== response.headers.get('x-save-schema'))
      throw new Error('save schema mismatch');
    return { saveSchemaVersion: bundle.saveSchemaVersion, data: bytes as S };
  }

  async load(
    slotId: SaveSlotId,
    context: { schema: number; migratesFrom?: number; migrate?: (save: SaveData<unknown>) => SaveData<S> },
  ): Promise<LoadResult<S>> {
    const query = new URLSearchParams({ schema: String(context.schema) });
    if (context.migratesFrom !== undefined) query.set('migratesFrom', String(context.migratesFrom));
    const listResponse = await this.fetcher(`${this.options.baseUrl}${savesPath(this.options.gameId)}?${query}`, {
      headers: { 'x-save-user': this.options.userId },
    });
    if (!listResponse.ok) throw new Error(`save list failed with ${listResponse.status}`);
    const listed = (await listResponse.json()) as { slots: ListedSlot[] };
    const slot = listed.slots.find((candidate) => candidate.slotId === slotId);
    if (!slot) return { status: 'empty' };
    if (slot.status === 'unsupported_old' || slot.status === 'incompatible_after_rollback') {
      return { status: slot.status, olderCompatible: slot.olderCompatible };
    }

    const saveResponse = await this.fetcher(`${this.options.baseUrl}${savesPath(this.options.gameId, slotId)}`, {
      headers: { 'x-save-user': this.options.userId, 'x-save-branch': this.options.branchId },
    });
    if (!saveResponse.ok) throw new Error(`save load failed with ${saveResponse.status}`);
    const bytes = new Uint8Array(await saveResponse.arrayBuffer());
    const revision = Number(saveResponse.headers.get('x-save-revision') ?? slot.headRevision);
    if (!Number.isSafeInteger(revision) || revision <= 0) throw new Error('invalid save revision');
    let save: SaveData<unknown>;
    if (saveResponse.headers.get('x-save-format') === 'ogm-imported-v1') {
      const bundle = await unpackImportedSave(bytes);
      if (String(bundle.saveSchemaVersion) !== saveResponse.headers.get('x-save-schema'))
        throw new Error('save schema mismatch');
      save = { saveSchemaVersion: bundle.saveSchemaVersion, data: bytes };
    } else save = decodeJson<unknown>(bytes);
    if (save.saveSchemaVersion === context.schema) {
      return { status: 'ok', save: save as SaveData<S>, revision };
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

  async lease(takeover = false): Promise<{ expiresAt: string; previousHolder?: string }> {
    if (this.disposed) throw new Error('save client closed');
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
      const response = await this.fetcher(`${this.options.baseUrl}${savesPath(this.options.gameId)}/lease`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-save-user': this.options.userId },
        body: JSON.stringify({ deviceId: this.options.deviceId, tabId: this.options.tabId, takeover }),
        signal,
      });
      return {
        response,
        result: response.ok ? ((await response.json()) as { expiresAt: string; previousHolder?: string }) : undefined,
      };
    });
    if (!response.ok) throw new Error(`play lease failed with ${response.status}`);
    if (this.disposed || this.suspended) return result!;
    for (const [slotId, state] of this.states) if (state === 'read_only') this.transition(slotId, 'idle');
    await this.drain(true);
    return result!;
  }
  private async heartbeat(): Promise<void> {
    if (this.disposed || this.suspended) return;
    const response = await this.withDeadline((signal) =>
      this.fetcher(`${this.options.baseUrl}${savesPath(this.options.gameId)}/lease/heartbeat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-save-user': this.options.userId },
        body: JSON.stringify({ deviceId: this.options.deviceId, tabId: this.options.tabId }),
        signal,
      }),
    );
    if (!this.disposed && !this.suspended && !response.ok) await this.lease(false);
  }

  /** Pause background sync without losing the baseline of the live game. */
  suspend(): void {
    if (this.suspended || this.disposed) return;
    this.suspended = true;
    for (const request of this.activeRequests) request.abort();
    this.onlineTarget.removeEventListener('online', this.onOnline);
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    if (this.heartbeatTimer !== undefined) clearInterval(this.heartbeatTimer);
    this.retryTimer = this.heartbeatTimer = undefined;
    this.retryAt = Infinity;
  }
  resume(): void {
    if (!this.suspended || this.disposed) return;
    this.suspended = false;
    this.onlineTarget.addEventListener('online', this.onOnline);
  }
  dispose(): void {
    if (this.disposed) return;
    this.suspend();
    this.disposed = true;
    void Promise.allSettled([this.operation, this.enqueueOperation, ...this.localWrites]).then(() =>
      this.options.outbox.close(),
    );
  }
}

import type { Profile, SaveData, SaveRevision } from '@ogm/contracts';

import type { LocalSaveStore, PortableSaveRecord } from './local-store.js';
import type { SaveState } from './machine.js';
import type { Outbox, OutboxEntry, SaveSlotId } from './outbox.js';

const KEEPALIVE_LIMIT = 60 * 1024;
const MAX_RETRY_MS = 60_000;

export type SaveInput<S> = SaveData<S> & {
  reason: SaveRevision['reason'];
  label?: string;
};

export type PutResult =
  | { state: 'saved_cloud'; revision: number }
  | { state: 'saved_local'; revision: number }
  | { state: 'conflict'; headRevision: number }
  | { state: 'read_only'; heldBy: string | null }
  | { state: 'queued' };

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

type SaveIdentity = { gameId: string; deviceId: string; buildId: string; now?: () => number };

type CloudSaveOptions = SaveIdentity & {
  mode?: 'cloud';
  baseUrl: string;
  tabId: string;
  branchId: string;
  releaseId?: string;
  outbox: Outbox;
  fetch?: typeof globalThis.fetch;
  onlineTarget?: EventTarget;
  encode?: (value: unknown) => Promise<Uint8Array>;
};

type LocalSaveOptions = SaveIdentity & {
  mode: 'local';
  /** The client owns this store connection and closes it on disposal. */
  store: LocalSaveStore;
  releaseId: string;
  profileId: string;
  profile?: Profile;
  /** Maximum UTF-8 record size, as a nonnegative safe integer. */
  maxBytes?: number;
};

export type SaveClientOptions = CloudSaveOptions | LocalSaveOptions;

type LoadContext<S> = { schema: number; migratesFrom?: number; migrate?: (save: SaveData<unknown>) => SaveData<S> };
type PutOptions = {
  hidden?: boolean;
  /** The expected cloud revision, or the server ancestor when creating a local slot. */
  ifMatch?: number;
  migratedFromRevision?: number;
};

async function gzipJson(value: unknown): Promise<Uint8Array> {
  const stream = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function decodeJson<S>(bytes: Uint8Array): SaveData<S> {
  return JSON.parse(new TextDecoder().decode(bytes)) as SaveData<S>;
}

export class SaveClient<S> {
  private readonly states = new Map<SaveSlotId, SaveState>();
  private readonly heads = new Map<SaveSlotId, number>();
  private readonly hosted?: { options: CloudSaveOptions } & Required<
    Pick<CloudSaveOptions, 'fetch' | 'onlineTarget' | 'encode'>
  >;
  private sequence = 0;
  private draining: Promise<void> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private disposed = false;

  constructor(private readonly options: SaveClientOptions) {
    if (options.mode === 'local') return;
    this.hosted = {
      options,
      fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
      onlineTarget: options.onlineTarget ?? window,
      encode: options.encode ?? gzipJson,
    };
    this.sequence = this.readSequence();
    this.hosted.onlineTarget.addEventListener('online', this.onOnline);
  }

  private get cloud() {
    if (!this.hosted) throw new Error('Cloud saves are unavailable in local mode');
    return this.hosted;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private sequenceKey(): string {
    return `ogm:saves:${this.options.gameId}:${this.options.deviceId}:client-seq`;
  }

  private readSequence(): number {
    try {
      const value = Number(localStorage.getItem(this.sequenceKey()));
      return Number.isSafeInteger(value) && value >= 0 ? value : 0;
    } catch {
      return 0;
    }
  }

  private nextSequence(): number {
    this.sequence += 1;
    try {
      localStorage.setItem(this.sequenceKey(), String(this.sequence));
    } catch {
      // IndexedDB still preserves the idempotency key for queued retries.
    }
    return this.sequence;
  }

  private transition(slotId: SaveSlotId, state: SaveState): void {
    this.states.set(slotId, state);
  }

  state(slotId: SaveSlotId): SaveState {
    return this.states.get(slotId) ?? 'idle';
  }

  async start(): Promise<void> {
    await this.drain(true);
  }

  async put(slotId: SaveSlotId, save: SaveInput<S>, options: PutOptions = {}): Promise<PutResult> {
    if (this.options.mode === 'local') {
      const record = await this.putLocal(this.options, slotId, save, options.ifMatch);
      return { state: 'saved_local', revision: record.baseRevision };
    }
    const { options: cloud, encode } = this.cloud;
    this.transition(slotId, 'pending_local');
    const sequence = this.nextSequence();
    const body = await encode({ saveSchemaVersion: save.saveSchemaVersion, data: save.data });
    const headers: Record<string, string> = {
      'content-type': 'application/octet-stream',
      'content-encoding': 'gzip',
      'if-match': String(options.ifMatch ?? this.heads.get(slotId) ?? 0),
      'idempotency-key': `${this.options.deviceId}:${sequence}`,
      'x-save-schema': String(save.saveSchemaVersion),
      'x-save-branch': cloud.branchId,
      'x-save-build': cloud.buildId,
      'x-save-reason': save.reason,
    };
    if (cloud.releaseId) headers['x-save-release'] = cloud.releaseId;
    if (save.label) headers['x-save-label'] = save.label;
    if (options.migratedFromRevision !== undefined) {
      headers['x-save-migrated-from'] = String(options.migratedFromRevision);
    }
    const entry: OutboxEntry = {
      key: `${this.options.gameId}:${this.options.deviceId}:${sequence}`,
      gameId: this.options.gameId,
      slotId,
      headers,
      body,
      hidden: options.hidden,
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.now(),
    };
    await cloud.outbox.enqueue(entry);
    this.transition(slotId, 'saved_local');
    if (options.hidden && body.byteLength > KEEPALIVE_LIMIT) {
      this.transition(slotId, 'queued');
      return { state: 'queued' };
    }
    return this.sendEntry(entry);
  }

  private async putLocal(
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

  private readonly onOnline = () => {
    void this.drain(true);
  };

  private scheduleRetry(delay: number): void {
    if (this.retryTimer !== undefined || this.disposed) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.drain();
    }, delay);
  }

  private async sendEntry(entry: OutboxEntry): Promise<PutResult> {
    const { options, fetch } = this.cloud;
    const { outbox, baseUrl } = options;
    try {
      const body = entry.body.buffer.slice(
        entry.body.byteOffset,
        entry.body.byteOffset + entry.body.byteLength,
      ) as ArrayBuffer;
      const response = await fetch(`${baseUrl}/saves/${encodeURIComponent(entry.gameId)}/${entry.slotId}`, {
        method: 'PUT',
        headers: entry.headers,
        body,
        keepalive: entry.hidden === true && entry.body.byteLength <= KEEPALIVE_LIMIT,
      });
      if (response.ok) {
        const result = (await response.json()) as { revision: number };
        await outbox.remove(entry.key);
        this.heads.set(entry.slotId, result.revision);
        this.transition(entry.slotId, 'saved_cloud');
        return { state: 'saved_cloud', revision: result.revision };
      }
      if (response.status === 409) {
        const result = (await response.json()) as { headRevision: number };
        await outbox.keepLocalCopy({
          key: `${entry.key}:conflict`,
          gameId: entry.gameId,
          slotId: entry.slotId,
          label: `Copy from ${this.options.deviceId}`,
          body: entry.body,
          createdAt: this.now(),
        });
        await outbox.remove(entry.key);
        this.heads.set(entry.slotId, result.headRevision);
        this.transition(entry.slotId, 'conflict');
        return { state: 'conflict', headRevision: result.headRevision };
      }
      if (response.status === 423) {
        const result = (await response.json()) as { heldBy: string | null };
        this.transition(entry.slotId, 'read_only');
        return { state: 'read_only', heldBy: result.heldBy };
      }
    } catch {
      // The entry stays durable and is retried below.
    }

    const attempts = entry.attempts + 1;
    const delay = Math.min(1_000 * 2 ** (attempts - 1), MAX_RETRY_MS);
    await outbox.enqueue({ ...entry, attempts, nextAttemptAt: this.now() + delay });
    this.transition(entry.slotId, 'queued');
    this.scheduleRetry(delay);
    return { state: 'queued' };
  }

  async drain(force = false): Promise<void> {
    if (this.options.mode === 'local') return;
    if (this.draining) return this.draining;
    this.draining = (async () => {
      for (const entry of await this.cloud.options.outbox.pending()) {
        if (this.state(entry.slotId) === 'read_only') continue;
        if (!force && entry.nextAttemptAt > this.now()) continue;
        await this.sendEntry(entry);
      }
    })();
    try {
      await this.draining;
    } finally {
      this.draining = undefined;
    }
  }

  async load(slotId: SaveSlotId, context: LoadContext<S>): Promise<LoadResult<S>> {
    if (this.options.mode === 'local') return this.loadLocal(this.options, slotId, context);
    const { options, fetch } = this.cloud;
    const { baseUrl, gameId } = options;
    const query = new URLSearchParams({ schema: String(context.schema) });
    if (context.migratesFrom !== undefined) query.set('migratesFrom', String(context.migratesFrom));
    const listResponse = await fetch(`${baseUrl}/saves/${encodeURIComponent(gameId)}?${query}`);
    if (!listResponse.ok) throw new Error(`save list failed with ${listResponse.status}`);
    const listed = (await listResponse.json()) as { slots: ListedSlot[] };
    const slot = listed.slots.find((candidate) => candidate.slotId === slotId);
    if (!slot) return { status: 'empty' };
    this.heads.set(slotId, slot.headRevision);
    if (slot.status === 'unsupported_old' || slot.status === 'incompatible_after_rollback') {
      return { status: slot.status, olderCompatible: slot.olderCompatible };
    }

    const saveResponse = await fetch(`${baseUrl}/saves/${encodeURIComponent(gameId)}/${slotId}`);
    if (!saveResponse.ok) throw new Error(`save load failed with ${saveResponse.status}`);
    const save = decodeJson<unknown>(new Uint8Array(await saveResponse.arrayBuffer()));
    if (slot.status === 'ok') return { status: 'ok', save: save as SaveData<S>, revision: slot.headRevision };
    if (!context.migrate) return { status: 'unsupported_old', olderCompatible: slot.olderCompatible };

    const migrated = context.migrate(save);
    const result = await this.put(
      slotId,
      { ...migrated, reason: 'migration' },
      { ifMatch: slot.headRevision, migratedFromRevision: slot.headRevision },
    );
    if (result.state !== 'saved_cloud') throw new Error(`migration upload ended in ${result.state}`);
    return { status: 'needs_migration', save: migrated, revision: result.revision };
  }

  private async loadLocal(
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
      const committed = await this.putLocal(options, slotId, { ...migrated, reason: 'migration' }, revision, record.id);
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
    const { options, fetch } = this.cloud;
    const { baseUrl, gameId, deviceId, tabId } = options;
    const response = await fetch(`${baseUrl}/saves/${gameId}/lease`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId, tabId, takeover }),
    });
    if (!response.ok) throw new Error(`play lease failed with ${response.status}`);
    const result = (await response.json()) as { expiresAt: string; previousHolder?: string };
    for (const [slotId, state] of this.states) if (state === 'read_only') this.transition(slotId, 'idle');
    if (this.heartbeatTimer === undefined) {
      this.heartbeatTimer = setInterval(() => {
        void this.heartbeat().catch(() => undefined);
      }, 15_000);
    }
    await this.drain(true);
    return result;
  }

  private async heartbeat(): Promise<void> {
    const { options, fetch } = this.cloud;
    const { baseUrl, gameId, deviceId, tabId } = options;
    await fetch(`${baseUrl}/saves/${gameId}/lease/heartbeat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId, tabId }),
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.options.mode === 'local') {
      this.options.store.close?.();
      return;
    }
    this.cloud.onlineTarget.removeEventListener('online', this.onOnline);
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    if (this.heartbeatTimer !== undefined) clearInterval(this.heartbeatTimer);
    this.cloud.options.outbox.close();
  }
}

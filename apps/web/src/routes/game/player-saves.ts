import { apiUrl } from '../../lib/api/origin';
import { Outbox, SaveClient } from '@gm/sdk/saves';
import {
  isSaveBytes,
  sameImportedSaveCompatibility,
  unpackImportedSave,
  type SaveData,
  type SaveListQuery,
  type SaveSlot,
} from '@ogm/contracts/browser';

import {
  getOptionalSaves,
  getSaveWithRevision,
  saveDeviceId,
  saveReason,
  tabId,
  type OptionalCapability,
  type SaveContext,
} from '../../features/editor/api';
import type { SaveSlotId } from '../../features/editor/hud/saves';
import { UnreadableSave } from '../../features/editor/save-api';
import { ApiError } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';
import {
  assertImportedSaveCompatible,
  assertRecoverableSave,
  boundedRead,
  IMPORTED_SAVE_READ_TIMEOUT_MS,
  listImportedSaveSlots,
  readCloudRevision,
  readImportedCloudRevision,
  type SaveManifest,
} from './save-read';
import { inUse, leasedFetch, onDeviceUse, SAVE_ELSEWHERE } from './save-lease';
import { PlayerSaveRecovery, type SaveRecoveryApi } from './save-recovery';

export { assertImportedSaveCompatible, assertRecoverableSave } from './save-read';

type SaveOrder = { stream: string; sequence: number };
export type SaveWriteOrdering = Pick<
  PlayerSaves,
  'writeGeneration' | 'waitForCheckpoint' | 'isSuperseded' | 'registerFrame' | 'writeForFrame'
>;

function saveOrder(save: SaveData<unknown>): SaveOrder | undefined {
  const order = (save as SaveData<unknown> & { _ogmOrder?: SaveOrder })._ogmOrder;
  return order && typeof order.stream === 'string' && Number.isSafeInteger(order.sequence) && order.sequence > 0
    ? order
    : undefined;
}

/** Said at every start and failed upload until the player chooses. */
export const SAVE_CONFLICT = 'Device and cloud saves differ. Choose one: Menu > More > Saves';

/** The player's account-bound outbox. Each upload reacquires the ordinary play lease before replay. */
export class PlayerSaves {
  readonly localFirst = true;
  private clientPromise?: Promise<SaveClient<unknown>>;
  private closed = false;
  private suspended = false;
  private activation = 0;
  private pendingWrites = 0;
  private readonly activeWrites = new Set<Promise<unknown>>();
  private generation = 0;
  private readonly durableOrders = new Map<string, number>();
  private readonly closedStreams = new Set<string>();
  private readonly frameRanks = new WeakMap<object, number>();
  private nextFrameRank = 0;
  private durableFrameRank = 0;
  private checkpointBarrier: Promise<void> = Promise.resolve();
  private notifiedOffline = false;
  private notifiedElsewhere = false;
  private stopWatchingUse?: () => void;
  private manifest?: SaveManifest;
  private keepsCopies = false;
  /** Start over from an older imported format: the first new save replaces this revision as a migration. */
  private replaces?: number;
  private releaseId?: string;
  private readonly cloudHeads = new Map<SaveSlotId, number>();
  private readonly prepared = new Map<SaveSlotId, { save: SaveData<unknown>; revision?: number; local: boolean }>();
  private readonly recoveryState: PlayerSaveRecovery;

  constructor(private readonly scope: { userId: string; gameId: string; branch: string; buildId: string }) {
    this.recoveryState = new PlayerSaveRecovery({
      scope,
      client: () => {
        this.requireRecoveryManifest();
        return this.client();
      },
      query: () => {
        const manifest = this.requireRecoveryManifest();
        return { schema: manifest.saveSchema, migratesFrom: manifest.migratesFrom };
      },
      verify: (save, allowMigration) => assertRecoverableSave(save, this.requireRecoveryManifest(), allowMigration),
      listCloud: (query, recovery) => {
        this.requireRecoveryManifest();
        return recovery ? listImportedSaveSlots(this.scope, query) : this.cloudList(query);
      },
      readCloud: (revision) => readImportedCloudRevision(this.scope, this.requireRecoveryManifest(), revision),
      replaceCloud: () =>
        this.manifest?.importedSave
          ? undefined
          : { read: (revision) => readCloudRevision(this.scope, revision), write: this.replaceCloud },
    });
  }

  /** Imported games always offer their copies. Others do while two saves need a choice or a copy of one is kept. */
  get recovery(): SaveRecoveryApi | undefined {
    return this.manifest && (this.manifest.importedSave || this.keepsCopies) ? this.recoveryState : undefined;
  }

  private readonly replaceCloud = (save: SaveData<unknown>, headRevision: number) =>
    this.write(this.scope.gameId, 'auto', save, headRevision, {
      branch: this.scope.branch,
      buildId: this.scope.buildId,
      releaseId: this.releaseId,
    });

  resetRecoverySession(): void {
    this.recoveryState.resetSession();
  }

  private requireRecoveryManifest(): SaveManifest {
    if (this.closed || this.suspended || !this.manifest) throw new Error('save recovery unavailable');
    return this.manifest;
  }

  private client(): Promise<SaveClient<unknown>> {
    this.clientPromise ??= Outbox.open('ogm-saves-v2').then((outbox) => {
      if (this.closed && this.pendingWrites === 0) {
        outbox.close();
        throw new Error('save client closed');
      }
      return new SaveClient({
        baseUrl: apiUrl('/api/v1'),
        userId: this.scope.userId,
        gameId: this.scope.gameId,
        deviceId: saveDeviceId(),
        tabId,
        branchId: this.scope.branch,
        buildId: this.scope.buildId,
        outbox,
        fetch: leasedFetch(this.scope, () => {
          if (!this.notifiedElsewhere) pushToast(SAVE_ELSEWHERE);
          this.notifiedElsewhere = true;
        }),
        onState: (_slot, state) => {
          if (state === 'queued' && !this.notifiedOffline) {
            this.notifiedOffline = true;
            pushToast('Saved on this device; waiting to sync');
          } else if (state === 'saved_cloud') this.notifiedOffline = false;
          else if (state === 'quota') pushToast('Save storage is full');
          else if (state === 'conflict') {
            this.keepsCopies = true;
            pushToast(SAVE_CONFLICT);
          }
        },
      });
    });
    return this.clientPromise;
  }

  async start(): Promise<void> {
    if (this.closed) throw new Error('save client closed');
    const activation = ++this.activation;
    this.suspended = false;
    const client = await this.client();
    if (this.closed || this.suspended || activation !== this.activation) return;
    client.resume();
    // The device the player opens, or comes back to, takes the save lease over from one left open elsewhere.
    void client.lease(inUse()).catch(() => undefined);
    this.stopWatchingUse ??= onDeviceUse(this.takeOver);
    await client.start();
  }

  private readonly takeOver = () => {
    if (this.closed || this.suspended) return;
    void this.clientPromise?.then((client) => client.lease(true)).catch(() => undefined);
  };

  async local(slotId: SaveSlotId) {
    const client = await this.client();
    const local = await client.loadLocal(slotId, undefined, false);
    if (!this.manifest?.importedSave && (await client.recoveryCopies('auto')).length > 0) this.keepsCopies = true;
    if (local) this.prepared.set(slotId, { save: local.save, revision: local.headRevision, local: true });
    else this.prepared.delete(slotId);
    return local;
  }

  /** Start over: the server keeps the unreadable cloud save for good first; an unsynced one stays on this device. */
  async keepUnreadable(revision?: number): Promise<void> {
    const prepared = revision === undefined ? this.prepared.get('auto') : undefined;
    this.prepared.delete('auto');
    const client = await this.client();
    await client.keepRevision('auto', revision ?? prepared?.revision ?? this.cloudHeads.get('auto'));
    if (prepared?.local) await client.keepRecoveryCopy('auto', prepared.save);
    /* The server refuses another format over a head it can read, and the fresh game writes the current one. */
    const current = this.manifest?.importedSave;
    if (current && prepared && !prepared.local && isSaveBytes(prepared.save.data)) {
      const { compatibility } = await unpackImportedSave(prepared.save.data);
      if (!sameImportedSaveCompatibility(compatibility, current)) this.replaces = prepared.revision;
    }
    this.keepsCopies ||= prepared?.local === true;
  }

  async adoptEmpty(slotId: SaveSlotId): Promise<void> {
    (await this.client()).adoptEmpty(slotId);
  }

  async protectUnversioned(slotId: SaveSlotId): Promise<void> {
    this.prepared.delete(slotId);
    (await this.client()).protectUnversioned(slotId);
  }

  /** Adopt a baseline only after the game confirms that it applied these exact bytes. */
  async confirmRead(slotId: SaveSlotId): Promise<void> {
    const prepared = this.prepared.get(slotId);
    if (!prepared) return;
    const client = await this.client();
    if (prepared.local) {
      await client.confirmLocal(slotId, prepared.save);
    } else if (prepared.revision !== undefined) {
      await client.cacheCloud(slotId, prepared.save, prepared.revision);
    }
    this.prepared.delete(slotId);
  }

  forManifest(manifest: SaveManifest): this {
    this.manifest = manifest;
    return this;
  }

  setReleaseId(releaseId: string | undefined): void {
    this.releaseId = releaseId;
  }

  async cloudList(query?: SaveListQuery): Promise<OptionalCapability<{ slots: SaveSlot[] }>> {
    const result = await boundedRead((signal) => getOptionalSaves(this.scope.gameId, query, this.scope.userId, signal));
    if (result.available)
      for (const slot of result.value.slots)
        this.cloudHeads.set(slot.slotId, Math.max(this.cloudHeads.get(slot.slotId) ?? 0, slot.headRevision));
    return result;
  }

  readonly list = async (
    _gameId: string,
    query?: SaveListQuery,
  ): Promise<OptionalCapability<{ slots: SaveSlot[] }>> => {
    let result: OptionalCapability<{ slots: SaveSlot[] }>;
    let offline = false;
    try {
      result = await this.cloudList(query);
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) throw error;
      offline = true;
      result = { available: true, value: { slots: [] } };
    }
    if (!result.available) return result;
    const slots = new Map(result.value.slots.map((slot) => [slot.slotId, slot]));
    for (const local of await (await this.client()).loadLocalSlots()) {
      if (offline || local.state !== 'cached') {
        const { slotId } = local;
        const schema = local.save.saveSchemaVersion;
        const status =
          query?.schema === undefined || query.schema === schema
            ? 'ok'
            : query.migratesFrom === schema
              ? 'needs_migration'
              : query.schema < schema
                ? 'incompatible_after_rollback'
                : 'unsupported_old';
        const cloud = slots.get(slotId);
        slots.set(slotId, {
          ...cloud,
          userId: this.scope.userId,
          gameId: this.scope.gameId,
          slotId,
          kind: slotId === 'auto' ? 'auto' : 'manual',
          headRevision: cloud?.headRevision ?? local.headRevision,
          status,
        });
      }
    }
    return { available: true, value: { slots: [...slots.values()] } };
  };

  readonly read = async (
    _gameId: string,
    slotId: SaveSlotId,
    requestedRevision?: number,
  ): Promise<SaveData<unknown>> => {
    const head = this.cloudHeads.get(slotId);
    const historical = requestedRevision !== undefined && head !== undefined && requestedRevision < head;
    const local = historical ? undefined : await this.local(slotId);
    let save: SaveData<unknown>;
    let revision: number | undefined;
    let cloudFetched = false;
    if (local && local.state !== 'cached') save = local.save;
    else {
      try {
        const result = await boundedRead(
          (signal) =>
            getSaveWithRevision(
              this.scope.gameId,
              slotId,
              this.scope.userId,
              this.scope.branch,
              signal,
              requestedRevision,
              this.manifest?.importedSave ? IMPORTED_SAVE_READ_TIMEOUT_MS : undefined,
            ),
          // Imported save bodies can be much larger than JSON saves and slot metadata.
          this.manifest?.importedSave ? IMPORTED_SAVE_READ_TIMEOUT_MS : undefined,
        );
        save = result.save;
        revision = result.revision;
        cloudFetched = true;
      } catch (error) {
        if (!local || error instanceof UnreadableSave || (error instanceof ApiError && error.status < 500)) throw error;
        save = local.save;
      }
    }
    if (isSaveBytes(save.data)) {
      if (!this.manifest) throw new Error('save manifest unavailable');
      await assertImportedSaveCompatible(save, this.manifest);
    }
    if (
      this.manifest?.saveSchema !== undefined &&
      save.saveSchemaVersion !== this.manifest.saveSchema &&
      save.saveSchemaVersion !== this.manifest.migratesFrom
    )
      throw new Error('save incompatible');
    if (historical) this.prepared.delete(slotId);
    else if (revision !== undefined) {
      this.cloudHeads.set(slotId, revision);
      this.prepared.set(slotId, { save, revision, local: false });
    } else if (cloudFetched) await this.protectUnversioned(slotId);
    return save;
  };

  private readonly writeNow = async (
    gameId: string,
    slotId: SaveSlotId,
    save: SaveData<unknown>,
    headRevision: number | undefined,
    context: SaveContext,
    acceptDurableLocal = false,
  ): Promise<unknown> => {
    if (this.closed || this.suspended) throw new Error('save client closed');
    if (gameId !== this.scope.gameId || context.branch !== this.scope.branch || context.buildId !== this.scope.buildId)
      throw new Error('save context changed');
    if (isSaveBytes(save.data)) {
      if (!this.manifest?.importedSave) throw new Error('save manifest unavailable');
    }
    this.pendingWrites += 1;
    try {
      const persisted = { ...save };
      Reflect.deleteProperty(persisted, '_ogmOrder');
      const localCheckpoint = slotId === 'auto' ? this.recoveryState.checkpoint(persisted) : undefined;
      if (localCheckpoint) {
        await localCheckpoint;
        return { state: 'saved_local' };
      }
      const replaces = slotId === 'auto' ? this.replaces : undefined;
      const reason = replaces === undefined ? saveReason(save) : 'migration';
      const migratedFromRevision = replaces ?? context.migratedFromRevision;
      const result = await (
        await this.client()
      ).put(
        slotId,
        { ...persisted, reason },
        {
          ifMatch: headRevision,
          durableOnly: true,
          advanceOwnHead: true,
          releaseId: context.releaseId ?? this.releaseId,
          ...(reason === 'hidden' ? { hidden: true } : {}),
          ...(isSaveBytes(save.data) ? { expectedCompatibility: this.manifest!.importedSave } : {}),
          ...(reason === 'migration' && migratedFromRevision !== undefined ? { migratedFromRevision } : {}),
        },
      );
      /* Only the first: every later save is of the current format, and a named source is never pruned. */
      if (replaces !== undefined) this.replaces = undefined;
      // `read_only` is not a failure: the save is queued on this device while another device holds the lease.
      if (
        !acceptDurableLocal &&
        (result.state === 'conflict' || result.state === 'quota' || result.state === 'invalid')
      )
        throw new Error(`save ${result.state}`);
      return result;
    } finally {
      this.pendingWrites -= 1;
      this.closeIfIdle();
    }
  };

  readonly write = (...args: Parameters<PlayerSaves['writeNow']>): Promise<unknown> => {
    const result = this.writeNow(...args);
    this.activeWrites.add(result);
    void result.then(
      () => this.activeWrites.delete(result),
      () => this.activeWrites.delete(result),
    );
    return result;
  };

  readonly writeForFrame = (
    frame: object,
    generation: number | undefined,
    ...args: Parameters<PlayerSaves['writeNow']>
  ): Promise<unknown> => {
    const rank = this.registerFrame(frame);
    return this.serializeMutation(async () => {
      if (rank < this.durableFrameRank) throw new Error('save frame retired');
      const superseded = this.isSuperseded(args[2], frame);
      if (
        superseded === true ||
        (superseded === undefined && generation !== undefined && generation !== this.generation)
      )
        throw new Error('save superseded');
      const value = await this.write(...args);
      this.durableFrameRank = Math.max(this.durableFrameRank, rank);
      return value;
    });
  };

  readonly writeGeneration = () => this.generation;
  readonly registerFrame = (frame: object) => {
    if (!this.frameRanks.has(frame)) this.frameRanks.set(frame, ++this.nextFrameRank);
    return this.frameRanks.get(frame)!;
  };
  readonly isSuperseded = (save: SaveData<unknown>, frame?: object): boolean | undefined => {
    const rank = frame ? this.registerFrame(frame) : undefined;
    if (rank !== undefined && rank < this.durableFrameRank) return true;
    const order = saveOrder(save);
    if (!order) return rank !== undefined && rank > this.durableFrameRank ? false : undefined;
    const durable = this.durableOrders.get(order.stream) ?? 0;
    // LÖVE restores only before startup, so a later retry of its migration predates any captured running state.
    const oldMigration =
      durable > 0 &&
      this.manifest?.importedSave?.engine === 'love-11.5' &&
      (save as SaveData<unknown> & { reason?: string }).reason === 'migration';
    return this.closedStreams.has(order.stream) || order.sequence <= durable || oldMigration;
  };

  readonly waitForCheckpoint = async () => {
    let observed: Promise<void>;
    do {
      observed = this.checkpointBarrier;
      await observed;
    } while (observed !== this.checkpointBarrier);
  };

  private serializeMutation<T>(work: () => Promise<T>): Promise<T> {
    const result = this.checkpointBarrier.then(work);
    this.checkpointBarrier = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Persist a final native snapshot before the frame is explicitly closed. */
  async checkpoint(save: SaveData<unknown>, options?: { closing?: boolean; frame?: object }): Promise<void> {
    const rank = options?.frame ? this.registerFrame(options.frame) : undefined;
    return this.serializeMutation(async () => {
      if (rank !== undefined && rank < this.durableFrameRank) throw new Error('save frame retired');
      await Promise.allSettled([...this.activeWrites]);
      if (rank !== undefined && rank < this.durableFrameRank) throw new Error('save frame retired');
      const local = await this.local('auto');
      await this.write(
        this.scope.gameId,
        'auto',
        save,
        this.cloudHeads.get('auto') ?? local?.headRevision,
        { branch: this.scope.branch, buildId: this.scope.buildId, releaseId: this.releaseId },
        true,
      );
      const order = saveOrder(save);
      if (order) {
        this.durableOrders.set(order.stream, Math.max(order.sequence, this.durableOrders.get(order.stream) ?? 0));
      }
      if (rank !== undefined) this.durableFrameRank = Math.max(this.durableFrameRank, rank);
      if (order && options?.closing) this.closedStreams.add(order.stream);
      this.generation += 1;
    });
  }

  private closeIfIdle(): void {
    if (this.closed && this.pendingWrites === 0) {
      const previous = this.clientPromise;
      this.clientPromise = undefined;
      void previous?.then((client) => client.dispose()).catch(() => undefined);
    }
  }

  suspend(): void {
    this.activation += 1;
    this.suspended = true;
    void this.clientPromise
      ?.then((client) => {
        if (this.suspended) client.suspend();
      })
      .catch(() => undefined);
  }

  dispose(): void {
    this.activation += 1;
    this.closed = true;
    this.stopWatchingUse?.();
    queueMicrotask(() => this.closeIfIdle());
  }
}

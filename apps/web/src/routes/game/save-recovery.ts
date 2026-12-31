import type { SaveClient } from '@gm/sdk/saves';
import { SaveSlotSchema, type SaveData, type SaveListQuery, type SaveSlot } from '@ogm/contracts/browser';
import type { OptionalCapability } from '../../features/editor/api';
import { ApiError } from '../../lib/api/client';
import { exportRecoveryFile, readRecoveryFile } from './save-recovery-file';

export type SaveRecoverySource = { kind: 'cloud'; revision: number } | { kind: 'local'; key: string };
export type RecoveryCopy = {
  key: string;
  createdAt: number;
  saveSchemaVersion?: number;
  status: SaveSlot['status'];
  conflict?: boolean;
  thumbnail?: string;
};
export type RecoverySnapshot = { cloud?: SaveSlot; local: RecoveryCopy[]; legacy: RecoveryCopy[] };
export type ReviewedRecoveryFile = { createdAt: number; saveSchemaVersion: number };

export interface SaveRecoveryApi {
  snapshot(): Promise<RecoverySnapshot>;
  read(source: SaveRecoverySource): Promise<SaveData<unknown>>;
  confirmCloud(save: SaveData<unknown>, revision: number): Promise<void>;
  confirmLocal(save: SaveData<unknown>, key: string): Promise<void>;
  exportCopy(kind: 'local' | 'legacy', key: string): Promise<Blob>;
  discard(key: string): Promise<void>;
  inspectFile(file: File): Promise<ReviewedRecoveryFile>;
  importCopy(reviewed: ReviewedRecoveryFile): Promise<void>;
  attributeLegacy(key: string): Promise<void>;
}

type Options = {
  scope: { gameId: string; branch: string };
  client(): Promise<SaveClient<unknown>>;
  query(): SaveListQuery;
  verify(save: SaveData<unknown>, allowMigration?: boolean): Promise<void>;
  listCloud(query: SaveListQuery, recovery: boolean): Promise<OptionalCapability<{ slots: SaveSlot[] }>>;
  readCloud(revision: number): Promise<SaveData<unknown>>;
  /** Undefined for an imported game, whose loaded copies stay apart from the cloud. */
  replaceCloud?(): ReplaceCloud | undefined;
};

type ReplaceCloud = {
  read(revision: number): Promise<SaveData<unknown>>;
  /** Store a save on top of a cloud revision. */
  write(save: SaveData<unknown>, headRevision: number): Promise<unknown>;
};

/** What a chosen save takes the place of, or joins if it is the cloud's newest itself. */
type CloudHead = { revision: number; replaced?: { save: SaveData<unknown>; createdAt: number } };

/** A copy that can't be read, or whose picture the cloud would refuse, is listed without one. */
async function pictureOf(copy: Promise<SaveData<unknown>>): Promise<string | undefined> {
  const save = await copy.catch(() => undefined);
  return SaveSlotSchema.shape.thumbnail.safeParse(save?.thumbnail).data;
}

export class PlayerSaveRecovery implements SaveRecoveryApi {
  private readonly reviews = new WeakMap<
    ReviewedRecoveryFile,
    { save: SaveData<unknown>; key: string; createdAt: number }
  >();
  private selection?: { source: SaveRecoverySource; save: SaveData<unknown>; head?: CloudHead };
  private generation = 0;
  private sessionCopyKey?: string;
  private lastCheckpoint?: { key: string; pending: Promise<void> };

  constructor(private readonly options: Options) {}

  async snapshot(): Promise<RecoverySnapshot> {
    const client = await this.options.client();
    const query = this.options.query();
    const listed = await this.options.listCloud({ ...query, historyFor: 'auto' }, true).catch((error: unknown) => {
      if (error instanceof ApiError && error.status < 500) throw error;
      return undefined;
    });
    const cloud = listed?.available ? listed.value.slots.find((slot) => slot.slotId === 'auto') : undefined;
    await client.keepWaiting('auto');
    const [local, legacy] = await Promise.all([client.recoveryCopies('auto'), client.legacyCopies('auto')]);
    function status(copy: { saveSchemaVersion?: number }): SaveSlot['status'] {
      const { saveSchemaVersion: schema } = copy;
      if (schema === undefined || query.schema === undefined || schema === query.schema) return 'ok';
      if (schema === query.migratesFrom) return 'needs_migration';
      return schema > query.schema ? 'incompatible_after_rollback' : 'unsupported_old';
    }
    const list = (copies: typeof legacy, read: (key: string) => Promise<SaveData<unknown>>) =>
      Promise.all(
        copies
          .reverse()
          .map(async (copy) => ({ ...copy, status: status(copy), thumbnail: await pictureOf(read(copy.key)) })),
      );
    const [localCopies, legacyCopies] = await Promise.all([
      list(local, (key) => client.readRecoveryCopy('auto', key)),
      list(legacy, (key) => client.readLegacyCopy('auto', key)),
    ]);
    return { cloud, local: localCopies, legacy: legacyCopies };
  }

  async read(source: SaveRecoverySource): Promise<SaveData<unknown>> {
    const generation = ++this.generation;
    this.selection = undefined;
    const save =
      source.kind === 'cloud' ? await this.options.readCloud(source.revision) : await this.readLocal(source.key);
    await this.options.verify(save);
    /* Before the game restarts: without the cloud, the chosen save could not be stored. */
    const head = await this.headFor(source);
    this.requireGeneration(generation);
    this.selection = { source, save, head };
    return save;
  }

  private async headFor(source: SaveRecoverySource): Promise<CloudHead | undefined> {
    const cloud = this.options.replaceCloud?.();
    if (!cloud) return undefined;
    const slot = await this.cloudHead();
    if (!slot?.headRevision) throw new Error('no save in the cloud');
    const { headRevision: revision, savedAt } = slot;
    if (source.kind === 'cloud' && source.revision === revision) return { revision };
    return {
      revision,
      replaced: { save: await cloud.read(revision), createdAt: Date.parse(savedAt ?? '') || Date.now() },
    };
  }

  private async cloudHead(): Promise<SaveSlot | undefined> {
    const listed = await this.options.listCloud(this.options.query(), false);
    return listed.available ? listed.value.slots.find((slot) => slot.slotId === 'auto') : undefined;
  }

  /** An ordinary game has one progress: the chosen save takes its place, and the others stay here as copies. */
  private async adopt(save: SaveData<unknown>, { revision, replaced }: CloudHead): Promise<void> {
    const generation = this.generation;
    const client = await this.options.client();
    this.requireGeneration(generation);
    /* The cloud forgets an older version after a few saves. */
    if (replaced) await client.keepRecoveryCopy('auto', replaced.save, { createdAt: replaced.createdAt });
    if (!(await this.accept(client, save, revision))) throw new Error('a newer save is waiting');
    if (replaced) await this.options.replaceCloud?.()?.write(save, revision);
  }

  /** The game may have saved again behind the open page. That save becomes a copy too, and blocks no choice. */
  private async accept(client: SaveClient<unknown>, save: SaveData<unknown>, revision: number): Promise<boolean> {
    await client.keepWaiting('auto');
    return client.acceptRecoveryCloud('auto', save, revision);
  }

  async confirmCloud(save: SaveData<unknown>, revision: number): Promise<void> {
    const generation = this.generation;
    const selected = this.selection;
    if (selected?.source.kind !== 'cloud' || selected.source.revision !== revision || selected.save !== save)
      throw new Error('save selection changed');
    this.selection = undefined;
    if (selected.head) return this.adopt(save, selected.head);
    const head = await this.cloudHead().catch((error: unknown) => {
      if (error instanceof ApiError && error.status < 500) throw error;
      return undefined;
    });
    const client = await this.options.client();
    this.requireGeneration(generation);
    const accepted = head?.headRevision === revision && (await this.accept(client, save, revision));
    this.requireGeneration(generation);
    this.sessionCopyKey = accepted ? undefined : crypto.randomUUID();
  }

  async confirmLocal(save: SaveData<unknown>, key: string): Promise<void> {
    const generation = this.generation;
    const selected = this.selection;
    if (selected?.source.kind !== 'local' || selected.source.key !== key || selected.save !== save)
      throw new Error('save selection changed');
    this.selection = undefined;
    if (selected.head) return this.adopt(save, selected.head);
    await this.options.client();
    this.requireGeneration(generation);
    // A new copy receives future checkpoints, while the selected original remains available.
    this.sessionCopyKey = crypto.randomUUID();
  }

  resetSession(): void {
    this.generation += 1;
    this.selection = undefined;
    this.sessionCopyKey = undefined;
  }

  private requireGeneration(generation: number): void {
    if (generation !== this.generation) throw new Error('save selection changed');
  }

  checkpoint(save: SaveData<unknown>): Promise<void> | undefined {
    const key = this.sessionCopyKey;
    if (key === undefined) return undefined;
    const snapshot = structuredClone(save);
    const pending = Promise.resolve(this.lastCheckpoint?.pending)
      .catch(() => undefined)
      .then(() => this.options.verify(snapshot, false))
      .then(() => this.options.client())
      .then((client) => client.keepRecoveryCopy('auto', snapshot, { key }));
    this.lastCheckpoint = { key, pending };
    return pending;
  }

  async exportCopy(kind: 'local' | 'legacy', key: string): Promise<Blob> {
    const client = await this.options.client();
    const copies = await (kind === 'local' ? client.recoveryCopies('auto') : client.legacyCopies('auto'));
    const copy = copies.find((candidate) => candidate.key === key);
    if (!copy) throw new Error('save copy not found');
    const save = kind === 'local' ? await this.readLocal(key) : await client.readLegacyCopy('auto', key);
    return exportRecoveryFile(this.options.scope, save, copy.createdAt);
  }

  async discard(key: string): Promise<void> {
    const client = await this.options.client();
    // The session can keep checkpointing if its previous on-device snapshot is discarded.
    if (key === this.sessionCopyKey) this.sessionCopyKey = crypto.randomUUID();
    if (this.lastCheckpoint?.key === key) await this.lastCheckpoint.pending.catch(() => undefined);
    await client.discardConflict(key);
  }

  async inspectFile(file: File): Promise<ReviewedRecoveryFile> {
    const { save, createdAt } = await readRecoveryFile(file, this.options.scope);
    await this.options.verify(save);
    const reviewed = { createdAt, saveSchemaVersion: save.saveSchemaVersion };
    this.reviews.set(reviewed, { save, key: crypto.randomUUID(), createdAt });
    return reviewed;
  }

  async importCopy(reviewed: ReviewedRecoveryFile): Promise<void> {
    const pending = this.reviews.get(reviewed);
    if (!pending) throw new Error('save file must be reviewed');
    await this.options.verify(pending.save);
    await (
      await this.options.client()
    ).keepRecoveryCopy('auto', pending.save, {
      key: pending.key,
      createdAt: pending.createdAt,
    });
    this.reviews.delete(reviewed);
  }

  async attributeLegacy(key: string): Promise<void> {
    const client = await this.options.client();
    const legacy = (await client.legacyCopies('auto')).find((copy) => copy.key === key);
    if (!legacy) throw new Error('older save not found');
    const save = await client.readLegacyCopy('auto', key);
    await this.options.verify(save);
    await (await this.options.client()).keepRecoveryCopy('auto', save, { createdAt: legacy.createdAt, legacyKey: key });
  }

  private async readLocal(key: string): Promise<SaveData<unknown>> {
    const local = await (await this.options.client()).loadLocal('auto', key);
    if (!local) throw new Error('save copy not found');
    return local.save;
  }
}

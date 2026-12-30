import {
  isSaveBytes,
  sameImportedSaveCompatibility,
  unpackImportedSave,
  type GameManifest,
  type SaveData,
  type SaveListQuery,
} from '@ogm/contracts/browser';

import { getOptionalSaves, getSaveWithRevision } from '../../features/editor/api';
import { UnreadableSave } from '../../features/editor/save-api';
import { ApiError } from '../../lib/api/client';

export const IMPORTED_SAVE_READ_TIMEOUT_MS = 30_000;
/**
 * For a save this device has no copy of, so there is nothing else to open. Behind a game's own download at 1.4 Mbit/s
 * the list alone took 11 s (#4784).
 */
export const ONLY_COPY_TIMEOUT_MS = 20_000;

export type SaveManifest = Pick<
  GameManifest,
  'importedSave' | 'importedSaveMigratesFrom' | 'migratesFrom' | 'saveSchema'
>;
type ReadScope = { gameId: string; userId: string; branch: string };

export async function assertImportedSaveCompatible(
  save: SaveData<unknown>,
  manifest: Pick<GameManifest, 'importedSave' | 'importedSaveMigratesFrom' | 'migratesFrom'>,
  allowMigration = true,
): Promise<void> {
  if (!isSaveBytes(save.data)) return;
  const bundle = await unpackImportedSave(save.data);
  const current = manifest.importedSave && sameImportedSaveCompatibility(bundle.compatibility, manifest.importedSave);
  const predecessor =
    allowMigration &&
    save.saveSchemaVersion === manifest.migratesFrom &&
    manifest.importedSaveMigratesFrom?.some((expected) =>
      sameImportedSaveCompatibility(bundle.compatibility, expected),
    );
  if (bundle.saveSchemaVersion !== save.saveSchemaVersion || (!current && !predecessor))
    throw new Error('imported save incompatible');
}

export async function assertRecoverableSave(
  save: SaveData<unknown>,
  manifest: SaveManifest,
  allowMigration = true,
): Promise<void> {
  const schema = save.saveSchemaVersion;
  const bytes = isSaveBytes(save.data);
  const migrates = allowMigration && schema !== manifest.saveSchema && schema === manifest.migratesFrom;
  if (
    (manifest.saveSchema !== undefined && schema !== manifest.saveSchema && !migrates) ||
    (manifest.importedSave ? !bytes && !migrates : bytes)
  )
    throw new Error('save incompatible');
  await assertImportedSaveCompatible(save, manifest, allowMigration);
}

/** No answer about the stored save: it may exist, and be newer than anything on this device. */
export class SaveNotFetched extends Error {
  constructor(cause: unknown) {
    super('save not fetched', { cause });
    this.name = 'SaveNotFetched';
  }
}

/** The answer, asked once more with `again` when the line failed. What the server refused is not asked again. */
export async function fetched<T>(first: Promise<T>, again?: () => Promise<T>): Promise<T> {
  try {
    return await first;
  } catch (error) {
    if (error instanceof UnreadableSave || (error instanceof ApiError && error.status < 500)) throw error;
    if (again) return fetched(again());
    throw new SaveNotFetched(error);
  }
}

export async function boundedRead<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 5_000,
  timedOut = new Error('save request timed out'),
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(timedOut);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function listImportedSaveSlots({ gameId, userId, branch }: ReadScope, query: SaveListQuery) {
  return boundedRead((signal) => getOptionalSaves(gameId, query, userId, signal, branch));
}

export async function readImportedCloudRevision(
  scope: ReadScope,
  manifest: SaveManifest,
  requestedRevision: number,
): Promise<SaveData<unknown>> {
  if (!Number.isSafeInteger(requestedRevision) || requestedRevision <= 0) throw new Error('invalid save revision');
  const listed = await listImportedSaveSlots(scope, {
    schema: manifest.saveSchema,
    migratesFrom: manifest.migratesFrom,
  });
  const slot = listed.available ? listed.value.slots.find((candidate) => candidate.slotId === 'auto') : undefined;
  const row =
    slot?.headRevision === requestedRevision
      ? slot
      : slot?.earlierRevisions?.find((candidate) => candidate.revision === requestedRevision);
  if (row?.status !== 'ok' && row?.status !== 'needs_migration') throw new Error('save revision unavailable');
  return readCloudRevision(scope, requestedRevision);
}

/** One version as the cloud keeps it, also when this build cannot load it. */
export async function readCloudRevision(scope: ReadScope, requestedRevision: number): Promise<SaveData<unknown>> {
  const { gameId, userId, branch } = scope;
  const { save, revision } = await boundedRead(
    (signal) =>
      getSaveWithRevision(gameId, 'auto', userId, branch, signal, requestedRevision, IMPORTED_SAVE_READ_TIMEOUT_MS),
    IMPORTED_SAVE_READ_TIMEOUT_MS,
  );
  if (revision !== requestedRevision) throw new Error('save revision changed');
  return save;
}

type SaveOrder = { stream: string; sequence: number };

export function saveOrder(save: SaveData<unknown>): SaveOrder | undefined {
  const order = (save as SaveData<unknown> & { _ogmOrder?: SaveOrder })._ogmOrder;
  return order && typeof order.stream === 'string' && Number.isSafeInteger(order.sequence) && order.sequence > 0
    ? order
    : undefined;
}

/**
 * The cloud revision of a save in an older imported format. Starting over from it writes the current format over it,
 * which the server takes only as a migration.
 */
export async function olderFormatRevision(
  prepared: { save: SaveData<unknown>; revision?: number; local: boolean } | undefined,
  current: GameManifest['importedSave'],
): Promise<number | undefined> {
  if (!current || !prepared || prepared.local || !isSaveBytes(prepared.save.data)) return undefined;
  const { compatibility } = await unpackImportedSave(prepared.save.data);
  return sameImportedSaveCompatibility(compatibility, current) ? undefined : prepared.revision;
}

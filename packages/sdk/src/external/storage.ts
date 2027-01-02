import {
  IMPORTED_SAVE_MAX_BYTES,
  IMPORTED_SAVE_MAX_FILES,
  ImportedSaveCompatibilitySchema,
  isSaveBytes,
  packImportedSave,
  sameImportedSaveCompatibility,
  unpackImportedSave,
  type ImportedSaveCompatibility,
  type SaveData,
} from '@ogm/contracts/browser';

import { createIndexedStorage, type ExternalIndexedConfig, type IndexedEntry } from './storage/indexed-storage.js';
import { createLocalStorage, type StorageEntry } from './storage/local-storage.js';
import { createMemfsStorage, isPortableRelativeFile, type ExternalMemfs, type MemfsFolder } from './storage/memfs.js';

export type { ExternalIndexedConfig, ExternalIndexedKey } from './storage/indexed-storage.js';
export type { ExternalMemfs } from './storage/memfs.js';

export const EXTERNAL_STORAGE_DEFAULT_BYTES = 4 * 1024 * 1024;

export interface ExternalStorageConfig {
  saveSchemaVersion: number;
  compatibility: ImportedSaveCompatibility;
  byteLimit?: number;
  entryLimit?: number;
  /** Keys to capture. Other localStorage keys remain in memory and share its quota. */
  localStorage?: readonly string[];
  /** Return true for valid restored data before any declared storage is changed. */
  validateLocalStorage?(values: ReadonlyMap<string, string>): boolean;
  indexedDB?: ExternalIndexedConfig;
  /** Either the files to capture, or `exclude`: every file below `root` except these files and folders. */
  memfs?: { root: string; files: readonly string[]; exclude?: never } | ({ root: string; files?: never } & MemfsFolder);
}

const localPath = 'local-storage.json';
const indexedPath = 'indexeddb.json';
const memfsPrefix = 'memfs/';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function namedKeys(keys: readonly string[], label: string) {
  if (new Set(keys).size !== keys.length || keys.some((key) => typeof key !== 'string')) {
    throw new Error(`Invalid or duplicate imported ${label}`);
  }
}

function parseRows(bytes: Uint8Array): unknown[][] {
  const value: unknown = JSON.parse(decoder.decode(bytes));
  if (!Array.isArray(value) || value.some((row) => !Array.isArray(row)))
    throw new Error('Invalid imported storage records');
  return value;
}

function validateMemfs({ root, files, exclude }: NonNullable<ExternalStorageConfig['memfs']>) {
  if (!files === !exclude) throw new Error('Imported MEMFS needs either files or exclude');
  if (!root.startsWith('/') || !isPortableRelativeFile(root.slice(1)) || !(files ?? []).every(isPortableRelativeFile)) {
    throw new Error('Invalid imported MEMFS path');
  }
  // A name to leave out may be one that no save can carry, so only its form is checked.
  if (exclude?.some((path) => path.split('/').some((part) => part === '' || part === '.' || part === '..')))
    throw new Error('Invalid excluded MEMFS path');
  const paths = (files ?? []).map((file) => file.normalize('NFC').toLowerCase());
  namedKeys(paths, 'MEMFS path');
  if (paths.some((path) => paths.some((parent) => path.startsWith(`${parent}/`)))) {
    throw new Error('Overlapping imported MEMFS paths');
  }
}

function validateStorageConfig(config: ExternalStorageConfig) {
  const { saveSchemaVersion } = config;
  if (!Number.isSafeInteger(saveSchemaVersion) || saveSchemaVersion < 0)
    throw new Error('Invalid imported save schema version');
  const compatibility = ImportedSaveCompatibilitySchema.parse(config.compatibility);
  const byteLimit = config.byteLimit ?? EXTERNAL_STORAGE_DEFAULT_BYTES;
  const entryLimit = config.entryLimit ?? IMPORTED_SAVE_MAX_FILES;
  if (
    !Number.isSafeInteger(byteLimit) ||
    byteLimit < 1 ||
    byteLimit > IMPORTED_SAVE_MAX_BYTES ||
    !Number.isSafeInteger(entryLimit) ||
    entryLimit < 1 ||
    entryLimit > IMPORTED_SAVE_MAX_FILES
  )
    throw new Error('Invalid imported storage quota');
  if (!config.localStorage && !config.indexedDB && !config.memfs)
    throw new Error('No imported storage backend declared');
  if (
    config.validateLocalStorage !== undefined &&
    (typeof config.validateLocalStorage !== 'function' || !config.localStorage)
  )
    throw new Error('Invalid imported localStorage validator');
  const declaredEntries =
    (config.localStorage?.length ?? 0) +
    (config.memfs?.files?.length ?? 0) +
    (config.indexedDB?.stores.reduce((total, store) => total + store.keys.length, 0) ?? 0);
  if (declaredEntries > entryLimit) throw new Error('Imported storage declarations exceed the entry limit');
  if (config.localStorage) namedKeys(config.localStorage, 'localStorage key');
  if (config.indexedDB) {
    const { name, version, stores } = config.indexedDB;
    if (!name || !Number.isSafeInteger(version) || version < 1 || !stores.length)
      throw new Error('Invalid imported IndexedDB schema');
    namedKeys(
      stores.map((store) => store.name),
      'IndexedDB store name',
    );
    for (const store of stores) {
      if (
        !store.name ||
        new Set(store.keys).size !== store.keys.length ||
        store.keys.some((key) => typeof key !== 'string' && (typeof key !== 'number' || !Number.isFinite(key)))
      )
        throw new Error('Invalid or duplicate imported IndexedDB key');
    }
  }
  if (config.memfs) {
    validateMemfs(config.memfs);
  }

  return { saveSchemaVersion, compatibility, byteLimit, entryLimit };
}

type StorageFile = { path: string; bytes: Uint8Array };
type Files = StorageFile[];

async function restoreBundle(
  bytes: Uint8Array,
  options: {
    saveSchemaVersion: number;
    compatibility: ImportedSaveCompatibility;
    local?: ReturnType<typeof createLocalStorage>;
    indexed?: ReturnType<typeof createIndexedStorage>;
    memfs?: ReturnType<typeof createMemfsStorage>;
    validateLocalStorage?: ExternalStorageConfig['validateLocalStorage'];
    requireActive(): void;
    requireWithinLimit(files: StorageFile[], entries: number): void;
  },
): Promise<void> {
  const { saveSchemaVersion, compatibility, local, indexed, memfs, requireActive, requireWithinLimit } = options;
  const bundle = await unpackImportedSave(bytes);
  if (
    bundle.saveSchemaVersion !== saveSchemaVersion ||
    !sameImportedSaveCompatibility(bundle.compatibility, compatibility)
  ) {
    throw new Error('Imported storage save compatibility does not match');
  }
  requireWithinLimit(bundle.files, bundle.files.length);
  const localEntries: StorageEntry[] = [];
  const indexedEntries: IndexedEntry[] = [];
  const nativeFiles = new Map<string, Uint8Array>();
  for (const { path, bytes: fileBytes } of bundle.files) {
    if (path === localPath && local) {
      for (const row of parseRows(fileBytes)) {
        if (row.length !== 2 || typeof row[0] !== 'string' || typeof row[1] !== 'string')
          throw new Error('Invalid localStorage record');
        localEntries.push([row[0], row[1]]);
      }
    } else if (path === indexedPath && indexed) {
      for (const row of parseRows(fileBytes)) {
        if (
          row.length !== 3 ||
          typeof row[0] !== 'string' ||
          (typeof row[1] !== 'string' && typeof row[1] !== 'number')
        )
          throw new Error('Invalid IndexedDB record');
        indexedEntries.push(row as unknown as IndexedEntry);
      }
    } else if (path.startsWith(memfsPrefix) && memfs?.accepts(path.slice(memfsPrefix.length))) {
      nativeFiles.set(path.slice(memfsPrefix.length), fileBytes);
    } else throw new Error('Undeclared imported storage file');
  }
  requireWithinLimit(bundle.files, localEntries.length + indexedEntries.length + nativeFiles.size);
  requireActive();
  const unlock = local?.lock();
  try {
    const applyLocal = local?.prepare(localEntries);
    if (options.validateLocalStorage && options.validateLocalStorage(new Map(localEntries)) !== true)
      throw new Error('Invalid restored localStorage');
    const applyIndexed = indexed?.prepare(indexedEntries);
    const undoNative = memfs?.restore(nativeFiles);
    try {
      await applyIndexed?.();
      requireActive();
      applyLocal?.();
    } catch (error) {
      try {
        undoNative?.();
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'Could not roll back imported storage restore', {
          cause: rollbackError,
        });
      }
      throw error;
    }
  } finally {
    unlock?.();
  }
}

function storageQuota(byteLimit: number, entryLimit: number) {
  return (files: StorageFile[], entries: number) => {
    if (entries > entryLimit || files.reduce((sum, file) => sum + file.bytes.byteLength, 0) > byteLimit) {
      throw new DOMException('Imported storage save quota exceeded', 'QuotaExceededError');
    }
  };
}

async function packStorageSave(
  saveSchemaVersion: number,
  compatibility: ImportedSaveCompatibility,
  files: Files,
): Promise<SaveData<Uint8Array>> {
  return { saveSchemaVersion, data: await packImportedSave({ saveSchemaVersion, compatibility, files }) };
}

function memfsCheckpoints(memfs: ReturnType<typeof createMemfsStorage> | undefined, requireActive: () => void) {
  let snapshot: Map<string, Uint8Array> | undefined;
  return {
    checkpoint() {
      requireActive();
      if (!memfs) throw new Error('Imported storage has no MEMFS declaration');
      snapshot = memfs.entries();
    },
    entries: () => snapshot ?? memfs?.entries() ?? new Map<string, Uint8Array>(),
    reset: () => {
      snapshot = undefined;
    },
  };
}

function declaredMemfs({ root, files, exclude }: NonNullable<ExternalStorageConfig['memfs']>, byteLimit: number) {
  return createMemfsStorage(root, files ? [...files].sort() : { exclude: [...(exclude ?? [])] }, byteLimit);
}

export function createExternalStorage(config: ExternalStorageConfig) {
  const { saveSchemaVersion, compatibility, byteLimit, entryLimit } = validateStorageConfig(config);
  const local = config.localStorage && createLocalStorage(config.localStorage, byteLimit, entryLimit);
  const indexed = config.indexedDB && createIndexedStorage(config.indexedDB, byteLimit, entryLimit);
  const memfs = config.memfs && declaredMemfs(config.memfs, byteLimit);
  let disposed = false;
  let working = 0;
  let tail = Promise.resolve();

  function requireActive() {
    if (disposed) throw new Error('Imported storage is disposed');
  }
  const checkpoints = memfsCheckpoints(memfs, requireActive);

  function enqueue<T>(operation: () => Promise<T>) {
    const result = tail.then(async () => {
      requireActive();
      working += 1;
      try {
        return await operation();
      } finally {
        working -= 1;
      }
    });
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  const requireWithinLimit = storageQuota(byteLimit, entryLimit);
  return {
    localStorage: local?.storage,
    indexedDB: indexed?.factory,
    indexedDBKeyRange: indexed?.keyRange,
    canCapture: () => !disposed && working === 0 && (indexed?.canCapture() ?? true),
    checkpointMemfs: checkpoints.checkpoint,
    attachMemfs(fs: ExternalMemfs) {
      requireActive();
      if (!memfs) throw new Error('Imported storage has no MEMFS declaration');
      if (working) throw new Error('Cannot attach MEMFS during a storage operation');
      memfs.attach(fs);
    },
    empty() {
      requireActive();
      return packStorageSave(saveSchemaVersion, compatibility, []);
    },
    capture() {
      return enqueue(async () => {
        const localEntries = local?.entries() ?? [];
        const indexedEntries = (await indexed?.entries()) ?? [];
        requireActive();
        const nativeFiles = checkpoints.entries();
        const files: Files = [];
        if (localEntries.length) files.push({ path: localPath, bytes: encoder.encode(JSON.stringify(localEntries)) });
        if (indexedEntries.length)
          files.push({ path: indexedPath, bytes: encoder.encode(JSON.stringify(indexedEntries)) });
        for (const [path, bytes] of nativeFiles) files.push({ path: `${memfsPrefix}${path}`, bytes });
        requireWithinLimit(files, localEntries.length + indexedEntries.length + nativeFiles.size);
        return packStorageSave(saveSchemaVersion, compatibility, files);
      });
    },
    restore(snapshot: SaveData<unknown>) {
      if (
        snapshot.saveSchemaVersion !== saveSchemaVersion ||
        !isSaveBytes(snapshot.data) ||
        snapshot.data.byteLength > IMPORTED_SAVE_MAX_BYTES
      ) {
        return Promise.reject(new Error('Imported storage save schema or bundle size is incompatible'));
      }
      const bytes = new Uint8Array(snapshot.data);
      return enqueue(() =>
        restoreBundle(bytes, {
          saveSchemaVersion,
          compatibility,
          local,
          indexed,
          memfs,
          validateLocalStorage: config.validateLocalStorage,
          requireActive,
          requireWithinLimit,
        }).then(checkpoints.reset),
      );
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      checkpoints.reset();
      try {
        indexed?.dispose();
      } finally {
        local?.dispose();
        memfs?.dispose();
      }
    },
  };
}

export type ExternalStorage = ReturnType<typeof createExternalStorage>;

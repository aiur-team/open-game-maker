import {
  MAX_OWNED_DATA_FILE_BYTES as MAX_FILE_BYTES,
  MAX_OWNED_DATA_FILES as MAX_FILES,
  MAX_OWNED_DATA_PACK_BYTES as MAX_PACK_BYTES,
  ownedDataFileSize,
  type OwnedDataFile,
  type OwnedDataImportFile,
} from './files';

/** Private, device-local storage for files supplied by a player. Nothing here contacts a server. */
export type { OwnedDataFile } from './files';
export type OwnedDataImport = {
  packId: string;
  files: readonly OwnedDataImportFile[];
  requiredPaths: readonly string[];
  edition?: string;
  /** A statement by the player, not proof of ownership or a licence. */
  provenance: 'player-confirmed';
};
export type OwnedDataPackInfo = {
  packId: string;
  edition?: string;
  provenance: 'player-confirmed';
  importedAt: string;
  persistent: boolean;
  files: { path: string; size: number }[];
};
export type OwnedDataPack = { info: OwnedDataPackInfo; files: OwnedDataFile[] };
export type OwnedDataPackListEntry = (OwnedDataPackInfo & { status: 'ready' }) | { packId: string; status: 'damaged' };

type OwnedDataSignOut = {
  checkCurrent(): Promise<void>;
  finish(): Promise<void>;
};

/** The local metadata or data files are inconsistent; no player data is included in this error. */
export class OwnedDataDamagedError extends Error {
  constructor() {
    super('Stored data pack is damaged');
    this.name = 'OwnedDataDamagedError';
  }
}

export class OwnedDataSignOutPendingError extends Error {
  constructor() {
    super('The signed-in session changed or is waiting to finish signing out');
    this.name = 'OwnedDataSignOutPendingError';
  }
}

export interface OwnedDataStoreDependencies {
  /** The currently authenticated app account; never use an ID supplied by a game. */
  currentUserId(): string | null | undefined;
  /** The current authentication session, kept in memory only to invalidate pending work on sign-out. */
  currentSessionId(): string | null | undefined;
  getRoot?: () => Promise<FileSystemDirectoryHandle>;
  requestPersistence?: () => Promise<boolean>;
  lock?: <T>(name: string, operation: () => Promise<T>) => Promise<T>;
  randomId?: () => string;
  now?: () => Date;
}

const BASE = 'ogm-owned-data-v1';
const POINTER = 'manifest.json';
const PENDING = 'pending';
const PACK_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/u;
const REVISION = /^[a-zA-Z0-9_-]{1,100}$/u;

async function storageKey(prefix: string, id: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  return `${prefix}-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

type RecordFile = { path: string; size: number; entry: string };
type PackRecord = OwnedDataPackInfo & { version: 1; revision: string; files: RecordFile[] };
type EmptyPointer = { version: 1; packId: string; empty: true };
type PackPointer = PackRecord | EmptyPointer;

function hasControlCharacters(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    // A lone surrogate is not a valid filename and can alias when encoded as UTF-8.
    if (code < 32 || code === 127 || (char.length === 1 && code >= 0xd800 && code <= 0xdfff)) return true;
  }
  return false;
}

function canonicalPath(path: string): string {
  return path.normalize('NFC').toLowerCase().normalize('NFC');
}

// WORKERFS and other JavaScript filesystem adapters use ordinary object maps.
const reservedSegments = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'].map(canonicalPath));

function safePath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length > 0 &&
    path.length <= 256 &&
    !path.includes('\\') &&
    !hasControlCharacters(path) &&
    path.split('/').every((part) => {
      if (part.length === 0 || part.length > 255 || part === '.' || part === '..') return false;
      return !reservedSegments.has(canonicalPath(part));
    })
  );
}

function validEdition(edition: unknown): edition is string | undefined {
  return (
    edition === undefined ||
    (typeof edition === 'string' && edition.length > 0 && edition.length <= 128 && !hasControlCharacters(edition))
  );
}

function validatePackId(id: string): void {
  if (!PACK_ID.test(id)) throw new Error('Invalid data pack ID');
}

function validatePaths(paths: readonly string[]): void {
  const seen = new Set<string>();
  const directories = new Map<string, string>();
  for (const path of paths) {
    if (!safePath(path)) throw new Error('Invalid data file path');
    const canonical = canonicalPath(path);
    if (seen.has(canonical)) throw new Error('Duplicate data file path');
    seen.add(canonical);
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join('/');
      const key = canonicalPath(parent);
      if (directories.has(key) && directories.get(key) !== parent) throw new Error('Conflicting data file paths');
      directories.set(key, parent);
    }
  }
  // Check both orders: a file cannot also be a directory on the target filesystem.
  for (const path of seen) {
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      if (seen.has(parts.slice(0, index).join('/'))) throw new Error('Conflicting data file paths');
    }
  }
}

function validateFiles(files: readonly OwnedDataImportFile[]): void {
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES)
    throw new Error('Invalid data file count');
  validatePaths(files.map((file) => file?.path));
  let total = 0;
  for (const file of files) {
    if ('blob' in file ? !(file.blob instanceof Blob) : typeof file.copyTo !== 'function')
      throw new Error('Invalid or oversized data file');
    const size = ownedDataFileSize(file);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES)
      throw new Error('Invalid or oversized data file');
    total += size;
    if (total > MAX_PACK_BYTES) throw new Error('Data pack exceeds the size limit');
  }
}

function validateImport(input: OwnedDataImport): void {
  validatePackId(input.packId);
  if (input.provenance !== 'player-confirmed' || !validEdition(input.edition)) throw new Error('Invalid provenance');
  validateFiles(input.files);
  if (!Array.isArray(input.requiredPaths) || input.requiredPaths.length === 0 || input.requiredPaths.length > MAX_FILES)
    throw new Error('Invalid required data files');
  const names = new Set(input.files.map((file) => file.path));
  for (const path of input.requiredPaths) {
    if (!safePath(path) || !names.has(path)) throw new Error(`Missing required data file: ${String(path)}`);
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && error.name === 'NotFoundError';
}

async function directory(
  parent: FileSystemDirectoryHandle,
  name: string,
): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    return await parent.getDirectoryHandle(name);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

async function fileHandle(parent: FileSystemDirectoryHandle, name: string): Promise<FileSystemFileHandle | undefined> {
  try {
    return await parent.getFileHandle(name);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

async function signOutStatus(
  base: FileSystemDirectoryHandle,
  marker: string,
): Promise<'pending' | 'complete' | undefined> {
  if (await fileHandle(base, marker)) return 'complete';
  if (await fileHandle(base, `pending-${marker}`)) return 'pending';
}

async function write(
  parent: FileSystemDirectoryHandle,
  name: string,
  data: OwnedDataImportFile | string,
  beforeCommit?: () => void,
): Promise<void> {
  const file = await parent.getFileHandle(name, { create: true });
  const stream = await file.createWritable();
  try {
    if (typeof data === 'string') {
      await stream.write(data);
    } else if ('blob' in data) {
      await stream.write(data.blob);
    } else {
      let size = 0;
      await data.copyTo(async (chunk) => {
        beforeCommit?.();
        size += chunk.byteLength;
        if (size > data.size) throw new Error('Unexpected data file size');
        await stream.write(chunk);
      });
      if (size !== data.size) throw new Error('Unexpected data file size');
    }
    beforeCommit?.();
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => undefined);
    throw error;
  }
}

function parseRecord(value: unknown, packId: string): PackRecord {
  if (typeof value !== 'object' || value === null) throw new OwnedDataDamagedError();
  const r = value as Record<string, unknown>;
  if (
    r.version !== 1 ||
    r.packId !== packId ||
    typeof r.revision !== 'string' ||
    !REVISION.test(r.revision) ||
    !validEdition(r.edition) ||
    r.provenance !== 'player-confirmed' ||
    typeof r.importedAt !== 'string' ||
    Number.isNaN(Date.parse(r.importedAt)) ||
    typeof r.persistent !== 'boolean' ||
    !Array.isArray(r.files) ||
    r.files.length === 0 ||
    r.files.length > MAX_FILES
  )
    throw new OwnedDataDamagedError();
  let total = 0;
  const files: RecordFile[] = r.files.map((value: unknown, index: number) => {
    if (typeof value !== 'object' || value === null) throw new OwnedDataDamagedError();
    const file = value as Record<string, unknown>;
    if (
      !safePath(file.path) ||
      typeof file.size !== 'number' ||
      !Number.isSafeInteger(file.size) ||
      file.size < 0 ||
      file.size > MAX_FILE_BYTES ||
      file.entry !== String(index)
    )
      throw new OwnedDataDamagedError();
    total += file.size;
    if (total > MAX_PACK_BYTES) throw new OwnedDataDamagedError();
    return { path: file.path, size: file.size, entry: file.entry };
  });
  try {
    validatePaths(files.map((file) => file.path));
  } catch {
    throw new OwnedDataDamagedError();
  }
  return {
    version: 1,
    packId,
    revision: r.revision,
    ...(r.edition === undefined ? {} : { edition: r.edition }),
    provenance: 'player-confirmed',
    importedAt: r.importedAt,
    persistent: r.persistent,
    files,
  };
}

async function hasNoPackData(pack: FileSystemDirectoryHandle, pointerPresent: boolean): Promise<boolean> {
  let foundPointer = false;
  for await (const entry of pack.values()) {
    if (!pointerPresent || entry.kind !== 'file' || entry.name !== POINTER) return false;
    foundPointer = true;
  }
  return pointerPresent ? foundPointer : true;
}

async function readPointer(pack: FileSystemDirectoryHandle, packId: string): Promise<PackPointer | undefined> {
  let pointer: FileSystemFileHandle | undefined;
  try {
    pointer = await fileHandle(pack, POINTER);
  } catch (error) {
    if (error instanceof Error && error.name === 'TypeMismatchError') throw new OwnedDataDamagedError();
    throw error;
  }
  if (!pointer) {
    if (await hasNoPackData(pack, false)) return undefined;
    throw new OwnedDataDamagedError();
  }
  const file = await pointer.getFile();
  // Failed initial file creation can leave an empty pointer. It is safe to retry only when no payload exists.
  if (file.size === 0 && (await hasNoPackData(pack, true))) return undefined;
  // The record contains file names and sizes, never file contents.
  if (file.size > 8 * 1024 * 1024) throw new OwnedDataDamagedError();
  const contents = await file.text();
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch {
    throw new OwnedDataDamagedError();
  }
  if (typeof value === 'object' && value !== null && 'empty' in value) {
    const record = value as Record<string, unknown>;
    if (record.version !== 1 || record.packId !== packId || record.empty !== true || Object.keys(record).length !== 3)
      throw new OwnedDataDamagedError();
    return { version: 1, packId, empty: true };
  }
  return parseRecord(value, packId);
}

async function revisionDirectory(
  pack: FileSystemDirectoryHandle,
  revision: string,
): Promise<FileSystemDirectoryHandle> {
  try {
    const current = await directory(pack, `r-${revision}`);
    if (!current) throw new OwnedDataDamagedError();
    return current;
  } catch (error) {
    if (error instanceof Error && error.name === 'TypeMismatchError') throw new OwnedDataDamagedError();
    throw error;
  }
}

async function loadFiles(
  pack: FileSystemDirectoryHandle,
  record: PackRecord,
  check: () => void,
): Promise<OwnedDataFile[]> {
  const revision = await revisionDirectory(pack, record.revision);
  const files: OwnedDataFile[] = [];
  for (const entry of record.files) {
    check();
    try {
      const handle = await fileHandle(revision, entry.entry);
      if (!handle) throw new OwnedDataDamagedError();
      const blob = await handle.getFile();
      if (blob.size !== entry.size) throw new OwnedDataDamagedError();
      files.push({ path: entry.path, blob });
    } catch (error) {
      check();
      if (isMissing(error) || (error instanceof Error && error.name === 'TypeMismatchError'))
        throw new OwnedDataDamagedError();
      throw error;
    }
  }
  return files;
}

async function cleanupPending(pack: FileSystemDirectoryHandle, pointer: PackPointer, check: () => void): Promise<void> {
  if ('revision' in pointer) await revisionDirectory(pack, pointer.revision);
  for await (const entry of pack.values()) {
    check();
    if (entry.kind !== 'directory' || !entry.name.startsWith('r-') || !REVISION.test(entry.name.slice(2))) continue;
    if ('revision' in pointer && entry.name === `r-${pointer.revision}`) continue;
    if (await fileHandle(entry, PENDING)) {
      check();
      await pack.removeEntry(entry.name, { recursive: true });
    }
  }
}

function info(record: PackRecord): OwnedDataPackInfo {
  return {
    packId: record.packId,
    ...(record.edition === undefined ? {} : { edition: record.edition }),
    provenance: record.provenance,
    importedAt: record.importedAt,
    persistent: record.persistent,
    files: record.files.map(({ path, size }) => ({ path, size })),
  };
}

/**
 * A single app origin owns this store. The account key prevents the app from mixing accounts; it is not
 * cryptographic isolation against same-origin scripts or another person with access to the browser profile.
 */
export function createOwnedDataStore(deps: OwnedDataStoreDependencies) {
  const getRoot =
    deps.getRoot ??
    (() => {
      if (!navigator.storage?.getDirectory) throw new Error('Device storage is unavailable');
      return navigator.storage.getDirectory();
    });
  const requestPersistence = deps.requestPersistence ?? (() => navigator.storage.persist());
  const lock =
    deps.lock ??
    (async <T>(name: string, operation: () => Promise<T>): Promise<T> => {
      if (!navigator.locks?.request) throw new Error('Device storage locking is unavailable');
      return navigator.locks.request(name, operation);
    });
  const randomId = deps.randomId ?? (() => crypto.randomUUID());

  async function currentAccount() {
    const user = deps.currentUserId();
    const session = deps.currentSessionId();
    if (!user || !session) throw new Error('Sign in to use owned game data');
    const check = () => {
      if (deps.currentUserId() !== user || deps.currentSessionId() !== session)
        throw new Error('The signed-in session changed');
    };
    const account = await storageKey('u', user);
    check();
    return { account, session, check };
  }

  async function withAccount<T>(
    operation: (
      account: string,
      check: () => void,
      registerRollback: (action: () => Promise<void>) => void,
    ) => Promise<T>,
  ): Promise<T> {
    const { account, session, check } = await currentAccount();
    return lock(`${BASE}:${account}`, async () => {
      check();
      const base = await directory(await getRoot(), BASE);
      if (base && (await signOutStatus(base, await storageKey('signed-out', session))))
        throw new OwnedDataSignOutPendingError();
      check();
      let rollback: (() => Promise<void>) | undefined;
      try {
        const value = await operation(account, check, (action) => {
          rollback = action;
        });
        check();
        return value;
      } catch (error) {
        try {
          check();
        } catch (sessionError) {
          try {
            await rollback?.();
          } catch {
            throw new Error('The signed-in session changed; the data import outcome is uncertain');
          }
          throw sessionError;
        }
        throw error;
      }
    });
  }

  async function findAccount(account: string): Promise<FileSystemDirectoryHandle | undefined> {
    const base = await directory(await getRoot(), BASE);
    return base && directory(base, account);
  }

  return {
    async importPack(input: OwnedDataImport): Promise<OwnedDataPackInfo> {
      // Copy mutable caller input before yielding to the filesystem or lock.
      if (!Array.isArray(input.files) || !Array.isArray(input.requiredPaths)) throw new Error('Invalid data files');
      input = {
        packId: input.packId,
        edition: input.edition,
        provenance: input.provenance,
        requiredPaths: [...input.requiredPaths],
        files: input.files.map((file) =>
          'blob' in file
            ? { path: file.path, blob: file.blob }
            : { path: file.path, size: file.size, copyTo: file.copyTo.bind(file) },
        ),
      };
      validateImport(input);
      return withAccount(async (account, check, registerRollback) => {
        const base = await (await getRoot()).getDirectoryHandle(BASE, { create: true });
        const user = await base.getDirectoryHandle(account, { create: true });
        const pack = await user.getDirectoryHandle(`p-${input.packId}`, { create: true });
        let previous = await readPointer(pack, input.packId);
        if (!previous) {
          // readPointer only accepts an absent or empty pointer here when there is no possible pack data.
          const empty: EmptyPointer = { version: 1, packId: input.packId, empty: true };
          check();
          await write(pack, POINTER, JSON.stringify(empty), check);
          previous = empty;
        }
        await cleanupPending(pack, previous, check);
        const previousPointer = JSON.stringify(previous);
        if ('revision' in previous) {
          const current = await revisionDirectory(pack, previous.revision);
          // This revision must be retained after its pointer is replaced, including across a crash.
          if (await fileHandle(current, PENDING)) {
            check();
            await current.removeEntry(PENDING);
          }
        }
        const revision = randomId();
        if (!REVISION.test(revision) || (await directory(pack, `r-${revision}`)))
          throw new Error('Invalid data revision');
        const staging = await pack.getDirectoryHandle(`r-${revision}`, { create: true });
        let committed = false;
        let pointerAttempted = false;
        try {
          // The marker is durable before the first byte of player data is written.
          check();
          await write(staging, PENDING, '', check);
          for (const [index, file] of input.files.entries()) {
            check();
            await write(staging, String(index), file, check);
          }
          let persistent = false;
          try {
            persistent = await requestPersistence();
          } catch {
            // Best effort: storage can still be used but the browser may evict it.
          }
          check();
          const record: PackRecord = {
            version: 1,
            packId: input.packId,
            revision,
            ...(input.edition === undefined ? {} : { edition: input.edition }),
            provenance: input.provenance,
            importedAt: (deps.now?.() ?? new Date()).toISOString(),
            persistent,
            files: input.files.map((file, index) => ({
              path: file.path,
              size: ownedDataFileSize(file),
              entry: String(index),
            })),
          };
          const recordJson = JSON.stringify(record);
          if (new Blob([recordJson]).size > 8 * 1024 * 1024) throw new Error('Data pack record is too large');
          // createWritable commits on close; a rejected close can still have replaced the old pointer.
          pointerAttempted = true;
          registerRollback(() => write(pack, POINTER, previousPointer));
          await write(pack, POINTER, recordJson, check);
          committed = true;
          return info(record);
        } finally {
          if (!committed) {
            let discard = !pointerAttempted;
            if (pointerAttempted) {
              // A rejected close can have an uncertain outcome. Never remove the staged files if the pointer
              // may have committed to them; that would turn a recoverable error into a damaged pack.
              try {
                const current = await readPointer(pack, input.packId);
                discard = !!current && (!('revision' in current) || current.revision !== revision);
              } catch {
                // Keep the files if the pointer itself cannot be read.
              }
            }
            if (discard) await pack.removeEntry(`r-${revision}`, { recursive: true }).catch(() => undefined);
          }
        }
      });
    },

    async getPack(packId: string): Promise<OwnedDataPack | undefined> {
      validatePackId(packId);
      return withAccount(async (account, check) => {
        const user = await findAccount(account);
        const pack = user && (await directory(user, `p-${packId}`));
        const record = pack && (await readPointer(pack, packId));
        if (!pack || !record) return undefined;
        const files = 'revision' in record ? await loadFiles(pack, record, check) : undefined;
        await cleanupPending(pack, record, check);
        if (!('revision' in record) || !files) return undefined;
        return { info: info(record), files };
      });
    },

    async listPacks(): Promise<OwnedDataPackListEntry[]> {
      return withAccount(async (account, check) => {
        const user = await findAccount(account);
        if (!user) return [];
        const records: OwnedDataPackListEntry[] = [];
        for await (const entry of user.values()) {
          check();
          if (entry.kind !== 'directory' || !entry.name.startsWith('p-')) continue;
          const packId = entry.name.slice(2);
          if (!PACK_ID.test(packId)) continue;
          try {
            const record = await readPointer(entry, packId);
            if (!record) continue;
            if ('revision' in record) await loadFiles(entry, record, check);
            await cleanupPending(entry, record, check);
            if ('revision' in record) records.push({ ...info(record), status: 'ready' });
          } catch (error) {
            check();
            if (!(error instanceof OwnedDataDamagedError)) throw error;
            records.push({ packId, status: 'damaged' });
          }
        }
        return records.sort((a, b) => a.packId.localeCompare(b.packId));
      });
    },

    /** Check for a cleanup candidate or interrupted sign-out without waiting behind an active import. */
    async hasCachedFiles(): Promise<boolean> {
      const { account, session, check } = await currentAccount();
      const base = await directory(await getRoot(), BASE);
      const marked = base && (await signOutStatus(base, await storageKey('signed-out', session)));
      check();
      if (marked) return true;
      const user = base && (await directory(base, account));
      check();
      if (!user) return false;
      for await (const entry of user.values()) {
        check();
        if (entry.name.startsWith('p-')) return true;
      }
      check();
      return false;
    },

    async deletePack(packId: string): Promise<void> {
      validatePackId(packId);
      return withAccount(async (account, check) => {
        const user = await findAccount(account);
        check();
        if (user)
          await user.removeEntry(`p-${packId}`, { recursive: true }).catch((error: unknown) => {
            if (!isMissing(error)) throw error;
          });
      });
    },

    async deleteAll(signOut?: OwnedDataSignOut): Promise<void> {
      const { account, session, check } = await currentAccount();
      return lock(`${BASE}:${account}`, async () => {
        const root = await getRoot();
        const base = signOut ? await root.getDirectoryHandle(BASE, { create: true }) : await directory(root, BASE);
        const marker = await storageKey('signed-out', session);
        const status = base && (await signOutStatus(base, marker));
        check();
        if (status && !signOut) throw new OwnedDataSignOutPendingError();
        if (status === 'complete') return signOut?.finish();
        const pending = `pending-${marker}`;
        if (base && signOut) {
          // A tab may still show an older session after another tab has signed in and written files.
          await signOut.checkCurrent();
          check();
          // Fence the old session before deletion so interrupted cleanup cannot be undone by a stale tab.
          await base.getFileHandle(pending, { create: true });
          check();
        }
        if (base)
          await base.removeEntry(account, { recursive: true }).catch((error: unknown) => {
            if (!isMissing(error)) throw error;
          });
        if (base && signOut) {
          await base.getFileHandle(marker, { create: true });
          await base.removeEntry(pending).catch(() => undefined);
        }
        check();
        await signOut?.finish();
      });
    },
  };
}

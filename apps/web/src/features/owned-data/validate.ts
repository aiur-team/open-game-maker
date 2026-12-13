import { ownedDataPathSchema, ownedDataSchema, type OwnedDataDeclaration } from '@ogm/contracts/game';

import {
  MAX_OWNED_DATA_FILE_BYTES,
  MAX_OWNED_DATA_FILES,
  MAX_OWNED_DATA_PACK_BYTES,
  ownedDataFileSize,
  type OwnedDataFile,
  type OwnedDataImportFile,
} from './files';

/** File contents never leave the browser through this validation path. */
export type SelectedOwnedFile = OwnedDataFile;

export interface ValidatedOwnedData<T extends OwnedDataImportFile = SelectedOwnedFile> {
  files: T[];
  edition?: string;
}

export class OwnedDataSelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OwnedDataSelectionError';
  }
}

// Web Crypto's digest API is not streaming. Refuse large marker hashes rather than loading a whole pack into memory.
const MAX_HASH_SIZE = 64 * 1024 * 1024;

function hasMarkers(files: readonly OwnedDataImportFile[], markers: readonly { path: string }[]): boolean {
  const paths = new Set(files.map(({ path }) => path));
  return markers.every(({ path }) => paths.has(path));
}

async function markerBytes(file: OwnedDataImportFile): Promise<ArrayBuffer> {
  if (ownedDataFileSize(file) > MAX_HASH_SIZE)
    throw new OwnedDataSelectionError('The edition marker is too large to check safely.');
  if ('blob' in file) return file.blob.arrayBuffer();
  const data = new Uint8Array(file.size);
  let offset = 0;
  await file.copyTo(async (chunk) => {
    if (chunk.byteLength > data.length - offset)
      throw new OwnedDataSelectionError('The edition marker has an invalid size.');
    data.set(chunk, offset);
    offset += chunk.byteLength;
  });
  if (offset !== data.length) throw new OwnedDataSelectionError('The edition marker has an invalid size.');
  return data.buffer;
}

async function sha256(file: OwnedDataImportFile): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', await markerBytes(file));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Validate paths and required marker files before storage. Folder pickers include the chosen folder's name;
 * remove exactly one common root only when doing so is necessary to match the declared marker paths.
 * This checks compatibility, not ownership or authorization to give the data to a game.
 */
export async function validateOwnedData<T extends OwnedDataImportFile>(
  selection: readonly T[],
  declaration: OwnedDataDeclaration,
): Promise<ValidatedOwnedData<T>> {
  declaration = ownedDataSchema.parse(declaration);
  if (selection.length === 0 || selection.length > MAX_OWNED_DATA_FILES)
    throw new OwnedDataSelectionError('Choose a valid number of files.');
  const seen = new Set<string>();
  const directories = new Map<string, string>();
  let total = 0;
  for (const file of selection) {
    const { path } = file;
    if (!ownedDataPathSchema.safeParse(path).success)
      throw new OwnedDataSelectionError('The selection contains an invalid path.');
    const key = path.normalize('NFC').toLowerCase().normalize('NFC');
    if (seen.has(key)) throw new OwnedDataSelectionError('The selection contains duplicate paths.');
    seen.add(key);
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join('/');
      const canonical = parent.normalize('NFC').toLowerCase().normalize('NFC');
      if (directories.has(canonical) && directories.get(canonical) !== parent)
        throw new OwnedDataSelectionError('The selection contains conflicting paths.');
      directories.set(canonical, parent);
    }
    const size = ownedDataFileSize(file);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_OWNED_DATA_FILE_BYTES)
      throw new OwnedDataSelectionError('The selection has an invalid file size.');
    total += size;
    if (!Number.isSafeInteger(total) || total > MAX_OWNED_DATA_PACK_BYTES)
      throw new OwnedDataSelectionError('The selection exceeds the size limit.');
  }
  for (const path of seen) {
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      if (seen.has(parts.slice(0, index).join('/')))
        throw new OwnedDataSelectionError('The selection contains conflicting paths.');
    }
  }

  let files = selection.map((file) =>
    'blob' in file
      ? { ...file, path: file.path, blob: file.blob }
      : { ...file, path: file.path, size: file.size, copyTo: file.copyTo.bind(file) },
  );
  if (!hasMarkers(files, declaration.detect)) {
    const firstRoot = files[0]!.path.split('/')[0]!;
    if (files.every(({ path }) => path.startsWith(`${firstRoot}/`))) {
      const relative = files.map((file) => ({ ...file, path: file.path.slice(firstRoot.length + 1) }));
      if (hasMarkers(relative, declaration.detect)) files = relative;
    }
  }
  if (!hasMarkers(files, declaration.detect)) {
    throw new OwnedDataSelectionError(
      `The selected files are missing: ${declaration.detect.map(({ path }) => path).join(', ')}`,
    );
  }

  if (!declaration.editions?.length) return { files };
  const byPath = new Map(files.map((file) => [file.path, file]));
  const hashes = new Map<string, string>();
  for (const edition of declaration.editions) {
    let matches = true;
    for (const [path, expected] of Object.entries(edition.sha256)) {
      const file = byPath.get(path);
      if (!file) {
        matches = false;
        break;
      }
      let actual = hashes.get(path);
      if (actual === undefined) {
        actual = await sha256(file);
        hashes.set(path, actual);
      }
      if (actual !== expected) {
        matches = false;
        break;
      }
    }
    if (matches) return { files, edition: edition.id };
  }
  throw new OwnedDataSelectionError('The selected files do not match a supported edition.');
}

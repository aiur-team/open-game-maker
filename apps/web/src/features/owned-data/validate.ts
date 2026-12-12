import { ownedDataPathSchema, ownedDataSchema, type OwnedDataDeclaration } from '@ogm/contracts/game';

/** File contents never leave the browser through this validation path. */
export interface SelectedOwnedFile {
  path: string;
  blob: Blob;
}

export interface ValidatedOwnedData {
  files: SelectedOwnedFile[];
  edition?: string;
}

const MAX_FILES = 10_000;
const MAX_FILE_SIZE = 4 * 1024 * 1024 * 1024;
const MAX_TOTAL_SIZE = 8 * 1024 * 1024 * 1024;
// Web Crypto's digest API is not streaming. Refuse large marker hashes rather than loading a whole pack into memory.
const MAX_HASH_SIZE = 64 * 1024 * 1024;

function hasMarkers(files: readonly SelectedOwnedFile[], markers: readonly { path: string }[]): boolean {
  const paths = new Set(files.map(({ path }) => path));
  return markers.every(({ path }) => paths.has(path));
}

async function sha256(blob: Blob): Promise<string> {
  if (blob.size > MAX_HASH_SIZE) throw new Error('The edition marker is too large to check safely.');
  const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Validate paths and required marker files before storage. Folder pickers include the chosen folder's name;
 * remove exactly one common root only when doing so is necessary to match the declared marker paths.
 * This checks compatibility, not ownership or authorization to give the data to a game.
 */
export async function validateOwnedData(
  selection: readonly SelectedOwnedFile[],
  declaration: OwnedDataDeclaration,
): Promise<ValidatedOwnedData> {
  declaration = ownedDataSchema.parse(declaration);
  if (selection.length === 0 || selection.length > MAX_FILES) throw new Error('Choose a valid number of files.');
  const seen = new Set<string>();
  const directories = new Map<string, string>();
  let total = 0;
  for (const { path, blob } of selection) {
    if (!ownedDataPathSchema.safeParse(path).success) throw new Error('The selection contains an invalid path.');
    const key = path.normalize('NFC').toLowerCase().normalize('NFC');
    if (seen.has(key)) throw new Error('The selection contains duplicate paths.');
    seen.add(key);
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join('/');
      const canonical = parent.normalize('NFC').toLowerCase().normalize('NFC');
      if (directories.has(canonical) && directories.get(canonical) !== parent)
        throw new Error('The selection contains conflicting paths.');
      directories.set(canonical, parent);
    }
    if (!Number.isSafeInteger(blob.size) || blob.size < 0 || blob.size > MAX_FILE_SIZE)
      throw new Error('The selection has an invalid file size.');
    total += blob.size;
    if (!Number.isSafeInteger(total) || total > MAX_TOTAL_SIZE)
      throw new Error('The selection exceeds the size limit.');
  }
  for (const path of seen) {
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      if (seen.has(parts.slice(0, index).join('/'))) throw new Error('The selection contains conflicting paths.');
    }
  }

  let files = selection.map(({ path, blob }) => ({ path, blob }));
  if (!hasMarkers(files, declaration.detect)) {
    const firstRoot = files[0]!.path.split('/')[0]!;
    if (files.every(({ path }) => path.startsWith(`${firstRoot}/`))) {
      const relative = files.map(({ path, blob }) => ({ path: path.slice(firstRoot.length + 1), blob }));
      if (hasMarkers(relative, declaration.detect)) files = relative;
    }
  }
  if (!hasMarkers(files, declaration.detect)) {
    throw new Error(`The selected files are missing: ${declaration.detect.map(({ path }) => path).join(', ')}`);
  }

  if (!declaration.editions?.length) return { files };
  const byPath = new Map(files.map(({ path, blob }) => [path, blob]));
  const hashes = new Map<string, string>();
  for (const edition of declaration.editions) {
    let matches = true;
    for (const [path, expected] of Object.entries(edition.sha256)) {
      const blob = byPath.get(path);
      if (!blob) {
        matches = false;
        break;
      }
      let actual = hashes.get(path);
      if (actual === undefined) {
        actual = await sha256(blob);
        hashes.set(path, actual);
      }
      if (actual !== expected) {
        matches = false;
        break;
      }
    }
    if (matches) return { files, edition: edition.id };
  }
  throw new Error('The selected files do not match a supported edition.');
}

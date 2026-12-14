import type { OwnedDataFile } from '@ogm/contracts/owned-data';

export type { OwnedDataFile } from '@ogm/contracts/owned-data';

const canonical = (path: string) => path.normalize('NFC').toLowerCase().normalize('NFC');
const reservedParts = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'].map(canonical));
const safePart = (part: string) =>
  part !== '' &&
  part.length <= 255 &&
  part !== '.' &&
  part !== '..' &&
  !reservedParts.has(canonical(part)) &&
  !Array.from(part).some((character) => {
    const code = character.charCodeAt(0);
    return (
      character === '\\' || code <= 31 || code === 127 || (character.length === 1 && code >= 0xd800 && code <= 0xdfff)
    );
  });

export function validRelativePath(path: string): boolean {
  return path.length > 0 && path.length <= 256 && path.split('/').every(safePart);
}

/** Reject paths WORKERFS cannot safely materialize and bound the size before handing a pack to an engine. */
export function validOwnedDataFiles(files: readonly OwnedDataFile[], maxBytes: number): boolean {
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes <= 0 ||
    !Array.isArray(files) ||
    files.length < 1 ||
    files.length > 10_000
  )
    return false;
  let total = 0;
  const names = new Set<string>();
  const directories = new Map<string, string>();
  for (const file of files) {
    if (
      !file ||
      typeof file.path !== 'string' ||
      !validRelativePath(file.path) ||
      !(file.blob instanceof Blob) ||
      !Number.isSafeInteger(file.blob.size) ||
      file.blob.size < 0 ||
      file.blob.size > 4 * 1024 ** 3 ||
      names.has(canonical(file.path))
    )
      return false;
    total += file.blob.size;
    if (!Number.isSafeInteger(total) || total > maxBytes) return false;
    names.add(canonical(file.path));
    const parts = file.path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join('/');
      const key = canonical(parent);
      if (directories.has(key) && directories.get(key) !== parent) return false;
      directories.set(key, parent);
    }
  }
  for (const path of names) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) if (names.has(parts.slice(0, i).join('/'))) return false;
  }
  return true;
}

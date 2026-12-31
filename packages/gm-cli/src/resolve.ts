import { stat } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';

import type { ResolvedCard } from '@ogm/asset-cards';
import { collectionParts, libraryRoot } from '@ogm/asset-cards/lock-entry';
import { isAtlasSpriteId } from '@ogm/asset-cards/lookup';
import { blobPath } from '@ogm/blob-store';
import type { LockEntry } from '@ogm/contracts';

import { resolveContainedPath } from './context.js';
import { sha256File } from './lock.js';

export { isLibraryVendor } from '@ogm/asset-cards/lookup';

export type EntrySource = NonNullable<LockEntry['source']>;

export type ResolvedFile = { path: string; absolute: string; sha256: string };

export type Resolution =
  /** `standIn`: this machine has no original, only a marked stand-in, whose files have their own hashes. */
  | { ok: true; primary: string; files: ResolvedFile[]; standIn?: true }
  | { ok: false; rule: 'missing-file' | 'sha-mismatch'; detail: string; fix: string };

export type Locations = {
  cwd: string;
  assetsRoot: string | null;
  blobRoot: string | null;
  /** Collection cards by id, for packs whose manifest names a non-default folder. */
  collections?: Record<string, ResolvedCard>;
  /** Where `gm assets use` keeps files from the app, on a machine without the library. */
  downloads?: string;
};

/** Lock entries written before `source` existed hold repo copies. */
export function entrySource(entry: LockEntry): EntrySource {
  return entry.source ?? 'vendored';
}

/**
 * Repo files a lock entry owns: none for library and blob entries; the primary and `files[]` for vendored ones.
 * Older locks did not list companions; those sit beside the primary under their library basename.
 */
export function repoPaths(entry: LockEntry, card?: ResolvedCard): string[] {
  if (entrySource(entry) !== 'vendored') return [];
  if (entry.files !== undefined) return [entry.path, ...entry.files.map((file) => file.path)];
  const companions = (card?.source?.files ?? [])
    .filter((file) => file.role === 'texture' || file.role === 'companion')
    .map((file) => join(dirname(entry.path), basename(file.path)).replaceAll(sep, '/'));
  return [entry.path, ...companions];
}

function fixFor(entry: LockEntry, source: EntrySource): string {
  if (source === 'vendored') {
    if (entry.id.startsWith('t3:'))
      return `restore game-owned file ${entry.path} or update its sha256 in assets.lock.json`;
    if (isAtlasSpriteId(entry.id))
      return 'replace the library-pack entry with a host reference or choose another asset; do not use Pixel Art Atlas rows';
    return `replace the library-pack entry with a host reference (gm assets use ${entry.id}) or choose another asset`;
  }
  if (source === 'blob') return 'restore the instance blob store (OGM_BLOB_ROOT) from its backup';
  const { tier, slug } = collectionParts(entry.id);
  return tier === 't2' ? `gm packs sync ${slug}` : `gm packs import <drop> --id ${slug}`;
}

async function containedFile(root: string, path: string): Promise<string | null> {
  try {
    const real = await resolveContainedPath(root, resolve(root, path));
    return real !== null && (await stat(real)).isFile() ? real : null;
  } catch (error) {
    if (['EACCES', 'EPERM', 'EIO', 'EMFILE', 'ENFILE'].includes((error as NodeJS.ErrnoException).code ?? ''))
      throw error;
    return null;
  }
}

async function resolveFetched(entry: LockEntry, downloads: string): Promise<Resolution> {
  const found = await (await import('./library-app/store.js')).fetchedFiles(entry, downloads);
  if (!found) {
    const detail = `${entry.path} is not on this machine, which has no asset library`;
    return { ok: false, rule: 'missing-file', detail, fix: `gm assets use ${entry.id}` };
  }
  const { files, standIn } = found;
  return { ok: true, primary: files[0]!.absolute, files, ...(standIn ? { standIn } : {}) };
}

/** Find an entry's primary file and every companion, each sha256-verified against the lock. */
export async function resolveEntry(entry: LockEntry, where: Locations): Promise<Resolution> {
  const source = entrySource(entry);
  const fix = fixFor(entry, source);
  const files = [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])];
  let root: string;
  if (source === 'vendored') root = where.cwd;
  else if (source === 'library') {
    if (where.assetsRoot === null) {
      if (where.downloads) return resolveFetched(entry, where.downloads);
      return { ok: false, rule: 'missing-file', detail: 'no asset library: OGM_ASSETS_ROOT is unset', fix };
    }
    const collectionId = entry.id.replace(/\/.*@/, '@');
    root = libraryRoot(where.assetsRoot, entry.id, where.collections?.[collectionId]);
  } else {
    if (where.blobRoot === null) {
      return { ok: false, rule: 'missing-file', detail: 'no blob store: OGM_BLOB_ROOT is unset', fix };
    }
    root = where.blobRoot;
  }

  let primary: string | null = null;
  const resolved: ResolvedFile[] = [];
  for (const file of files) {
    const absolute =
      source === 'blob'
        ? await containedFile(root, blobPath(root, `sha256:${file.sha256}`))
        : await containedFile(root, file.path);
    if (absolute === null) {
      return { ok: false, rule: 'missing-file', detail: `${file.path} is missing from the ${source} source`, fix };
    }
    if ((await sha256File(absolute)) !== file.sha256) {
      return { ok: false, rule: 'sha-mismatch', detail: `${file.path} sha256 does not match the lock`, fix };
    }
    primary ??= absolute;
    resolved.push({ ...file, absolute });
  }
  return { ok: true, primary: primary!, files: resolved };
}

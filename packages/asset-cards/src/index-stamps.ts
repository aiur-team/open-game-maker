import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * A pack's cheap change signature: its collection card (mtime, size) and the mtime of every directory under its
 * `cards/` tree. Adding, removing or renaming a card (atomic writes included) changes a directory; an in-place card
 * edit does not, so only callers that also check the files they return may rely on stamps alone (#1896).
 */
export type PackStamp = { collection: [number, number]; dirs: Array<[string, number]> };
export type LibraryStamps = { tops: Array<[string, string[]]>; packs: Record<string, PackStamp> };

const TOPS = ['packs', 'inspiration', 'sets'];
const MISSING = -1;

async function names(path: string): Promise<string[]> {
  try {
    return (await readdir(path)).sort();
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return [];
    throw error;
  }
}

async function stampOf(path: string): Promise<[number, number]> {
  try {
    const info = await stat(path);
    return [info.mtimeMs, info.size];
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return [MISSING, MISSING];
    throw error;
  }
}

/** Walk directories only, as `cardFiles` would: an `.indexignore`d tree contributes just its `cards` directory. */
async function packStamp(root: string, key: string): Promise<PackStamp> {
  const dirs: PackStamp['dirs'] = [];
  const visit = async (path: string, top: boolean) => {
    const [mtime] = await stampOf(join(root, path));
    dirs.push([path, mtime]);
    if (mtime === MISSING) return;
    let entries;
    try {
      entries = await readdir(join(root, path), { withFileTypes: true });
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
      throw error;
    }
    if (top && entries.some((entry) => entry.name === '.indexignore')) return;
    for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1)))
      await visit(join(path, entry.name), false);
  };
  const collection = await stampOf(join(root, key, 'collection.card.json'));
  await visit(join(key, 'cards'), true);
  return { collection, dirs };
}

export async function captureStamps(root: string): Promise<LibraryStamps> {
  const tops: LibraryStamps['tops'] = [];
  const packs: LibraryStamps['packs'] = {};
  for (const top of TOPS) {
    const ids = await names(join(root, top));
    tops.push([top, ids]);
    for (let at = 0; at < ids.length; at += 32) {
      const keys = ids.slice(at, at + 32).map((id) => `${top}/${id}`);
      const stamps = await Promise.all(keys.map((key) => packStamp(root, key)));
      keys.forEach((key, position) => (packs[key] = stamps[position]!));
    }
  }
  return { tops, packs };
}

export async function packChanged(root: string, key: string, stamp: PackStamp): Promise<boolean> {
  const collection = await stampOf(join(root, key, 'collection.card.json'));
  if (collection[0] !== stamp.collection[0] || collection[1] !== stamp.collection[1]) return true;
  for (const [path, mtime] of stamp.dirs) if ((await stampOf(join(root, path)))[0] !== mtime) return true;
  return false;
}

/** Pack keys (`<top>/<id>`) added, removed or changed since `saved`; empty when the library matches. */
export async function changedPacks(root: string, saved: LibraryStamps): Promise<string[]> {
  const changed: string[] = [];
  for (const [top, before] of saved.tops) {
    const now = await names(join(root, top));
    const known = new Set(before);
    for (const id of now) if (!known.has(id)) changed.push(`${top}/${id}`);
    const present = new Set(now);
    for (const id of before) if (!present.has(id)) changed.push(`${top}/${id}`);
  }
  const keys = Object.keys(saved.packs).filter((key) => !changed.includes(key));
  for (let at = 0; at < keys.length; at += 64) {
    const batch = keys.slice(at, at + 64);
    const flags = await Promise.all(batch.map((key) => packChanged(root, key, saved.packs[key]!)));
    batch.forEach((key, position) => flags[position] && changed.push(key));
  }
  return changed;
}

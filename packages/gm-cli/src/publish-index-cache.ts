import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

import {
  CARD_INDEX_VERSION,
  INDEX_PATH,
  cardFiles,
  findCards,
  loadIndex,
  readIndexJson,
  type CardIndex,
} from '@ogm/asset-cards';

const exec = promisify(execFile);
const tops = ['packs', 'inspiration', 'sets'];
type Signature = { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number };
type Cache = { version: 1; signature: Signature; ids: string[]; index: CardIndex };

/** The saved index with only the cards this lock uses, parsed off the caller's event loop. */
async function readSelectedIndex(path: string, ids: readonly string[]): Promise<CardIndex> {
  const data = (await readIndexJson(path, ids)) as Partial<CardIndex>;
  if (
    data.version !== CARD_INDEX_VERSION ||
    !Array.isArray(data.cards) ||
    !Array.isArray(data.inputs) ||
    !Array.isArray(data.soundSets) ||
    !Array.isArray(data.errors) ||
    !data.collections ||
    typeof data.collections !== 'object'
  )
    throw new Error('invalid card index');
  return data as CardIndex;
}

function signature(file: Signature): Signature {
  return { dev: file.dev, ino: file.ino, size: file.size, mtimeMs: file.mtimeMs, ctimeMs: file.ctimeMs };
}

function sameSignature(a: Signature, b: Signature): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

async function entries(path: string): Promise<string[]> {
  try {
    return await readdir(path);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return [];
    throw error;
  }
}

async function maybeLstat(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
    throw error;
  }
}

/** Reproduce the global index's file-set and mtime checks without transferring every stat through Node. */
async function fresh(root: string, inputs: readonly string[], built: number): Promise<boolean> {
  root = resolve(root);
  const files: string[] = [];
  const dirs: string[] = [];
  for (const top of tops) {
    const ids = await entries(join(root, top));
    for (let at = 0; at < ids.length; at += 32) {
      const packs = await Promise.all(
        ids.slice(at, at + 32).map(async (id) => {
          const base = join(root, top, id);
          const collectionPath = join(base, 'collection.card.json');
          const cards = join(base, 'cards');
          const [collectionStat, ignoreStat, cardsStat] = await Promise.all([
            maybeLstat(collectionPath),
            maybeLstat(join(cards, '.indexignore')),
            maybeLstat(cards),
          ]);
          const collection = collectionStat ? collectionPath : null;
          const stale = !!(
            (collectionStat && (!collectionStat.isFile() || collectionStat.mtimeMs > built)) ||
            (cardsStat && (!cardsStat.isDirectory() || cardsStat.mtimeMs > built))
          );
          return { collection, cards: cardsStat && !ignoreStat ? cards : null, stale };
        }),
      );
      for (const pack of packs) {
        if (pack.stale) return false;
        if (pack.collection) files.push(pack.collection);
        if (pack.cards) dirs.push(pack.cards);
      }
    }
  }
  if (dirs.length) {
    // Symlinks and non-GNU find fall back to loadIndex rather than weakening its freshness check.
    const result = await exec(
      '/usr/bin/find',
      [
        ...dirs,
        '(',
        '-type',
        'l',
        '-o',
        '(',
        '-name',
        '*.card.json',
        '!',
        '-type',
        'f',
        ')',
        ')',
        '-printf',
        '\\0',
        '-o',
        '(',
        '-name',
        '*.card.json',
        '-type',
        'f',
        '-printf',
        '%p\\0',
        '-newermt',
        new Date(built).toISOString(),
        '-printf',
        '\\0',
        ')',
      ],
      {
        encoding: 'buffer',
        maxBuffer: 256 * 1024 * 1024,
        timeout: 60_000,
      },
    );
    const fields = result.stdout.toString('utf8').split('\0');
    fields.pop();
    if (fields.some((field) => field.length === 0)) return false;
    for (const file of fields) files.push(file);
  }
  const expected = new Set(inputs);
  if (expected.size !== inputs.length || files.length !== inputs.length) return false;
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  const actual: string[] = [];
  for (const file of files) {
    if (!file.startsWith(prefix)) return false;
    const path = file.slice(prefix.length);
    if (!expected.delete(path)) return false;
    actual.push(path);
  }
  // cardFiles orders top-level families, then pack names, collection first, then card paths.
  const orderKey = (path: string) => {
    const [top, pack, ...rest] = path.split(sep);
    return `${tops.indexOf(top!)}\0${pack}\0${rest[0] === 'collection.card.json' ? '0' : '1'}\0${rest.join(sep)}`;
  };
  const ordered = actual.map((path) => ({ path, key: orderKey(path) }));
  ordered.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return expected.size === 0 && ordered.every(({ path }, at) => path === inputs[at]);
}

function cacheFile(root: string, scope: string, cacheRoot: string): string {
  const key = createHash('sha256')
    .update(JSON.stringify([root, scope]))
    .digest('hex');
  return join(cacheRoot, `${key}.json`);
}

/** Return a cached subset only after the authoritative index and all of its inputs are proven fresh. */
export async function tryLoadPublishIndex(
  root: string,
  ids: readonly string[],
  cacheRoot: string,
  scope: string,
): Promise<CardIndex | null> {
  const cachePath = cacheFile(root, scope, cacheRoot);
  const indexPath = join(root, INDEX_PATH);
  try {
    const before = signature(await stat(indexPath));
    const cache = JSON.parse(await readFile(cachePath, 'utf8')) as Cache;
    if (
      cache.version === 1 &&
      Array.isArray(cache.ids) &&
      JSON.stringify(cache.ids) === JSON.stringify([...new Set(ids)].sort()) &&
      sameSignature(before, cache.signature) &&
      cache.index.version === CARD_INDEX_VERSION &&
      Array.isArray(cache.index.cards) &&
      Array.isArray(cache.index.inputs) &&
      Array.isArray(cache.index.soundSets) &&
      Array.isArray(cache.index.errors) &&
      !!cache.index.collections &&
      typeof cache.index.collections === 'object' &&
      (await fresh(root, cache.index.inputs, before.mtimeMs)) &&
      sameSignature(before, signature(await stat(indexPath)))
    ) {
      return cache.index;
    }
  } catch {
    // Missing, invalid, or unreadable cache is never authority to publish.
  }
  return null;
}

/** Read a selected subset only when the on-disk index itself has a complete freshness proof. */
export async function readFreshPublishIndex(
  root: string,
  ids: readonly string[],
): Promise<{ index: CardIndex; signature: Signature } | null> {
  const indexPath = join(root, INDEX_PATH);
  try {
    const before = signature(await stat(indexPath));
    const index = await readSelectedIndex(indexPath, ids);
    if (!index.inputs || !(await fresh(root, index.inputs, before.mtimeMs))) return null;
    const after = signature(await stat(indexPath));
    return sameSignature(before, after) ? { index, signature: after } : null;
  } catch {
    return null;
  }
}

/** Cache only locked cards, preserving the authoritative index's duplicate order and collections. */
export async function loadPublishIndex(
  root: string,
  ids: readonly string[],
  cacheRoot: string | null,
  scope: string,
  readOnly = false,
): Promise<CardIndex> {
  // A check reads the cards themselves: it saves no index, and rebuilding an old one took minutes (#3417).
  if (readOnly) return (await findCards(root, await cardFiles(root)))(ids);
  if (!cacheRoot) return loadIndex(root);
  const cached = await tryLoadPublishIndex(root, ids, cacheRoot, scope);
  if (cached) return cached;
  const selected = [...new Set(ids)].sort();
  const cachePath = cacheFile(root, scope, cacheRoot);
  const snapshot = await readFreshPublishIndex(root, selected);
  if (!snapshot) return loadIndex(root);
  // Do not delay use of the verified snapshot while serializing the cache. A later reader independently checks
  // the disk signature and every input again, so a concurrent update only makes this entry a miss.
  setImmediate(() => {
    void (async () => {
      const temporary = `${cachePath}.${randomUUID()}.tmp`;
      try {
        const entry: Cache = { version: 1, signature: snapshot.signature, ids: selected, index: snapshot.index };
        await mkdir(cacheRoot, { recursive: true });
        await writeFile(temporary, JSON.stringify(entry), { flag: 'wx', mode: 0o600 });
        await rename(temporary, cachePath);
      } catch {
        // Cache writes affect performance only; the disk snapshot was already verified.
      } finally {
        await unlink(temporary).catch(() => undefined);
      }
    })();
  });
  return snapshot.index;
}

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, dirname, join, posix } from 'node:path';

import { ATLAS_PACK, ATLAS_VERSION, atlasRowId, isAtlasRenderedPath } from './atlas-identity.js';
import { inventoryStamp, inventoryStampsCurrent, sameStamp, type InventoryStamp } from './inventory-snapshot-cache.js';
import { inventoryCard } from './inventory-snapshot-card.js';
import { inventoryPathHash } from './inventory-snapshot-path.js';
import type { InventoryRecord } from './inventory-snapshot-records.js';
import { packOf } from './families.js';
import { inPack, validateCatalogue } from './vendored-inventory.js';
import { verifiedAssetSources, type Source } from './verified-sources.js';

/** The folders that hold a collection's own files under its id. The first three hold its cards. */
const collectionTops = ['packs', 'sets', 'inspiration'];
const tops = [...collectionTops, 'derived'];
const linePattern = /^([0-9a-f]{64}) {2}([0-9]+) {2}([^\n]+)$/u;

type Scan = {
  root: string;
  records: Map<string, InventoryRecord>;
  stamps: Map<string, InventoryStamp>;
  manifests: Set<string>;
  prior: ReadonlyMap<string, InventoryStamp>;
};

function add(scan: Scan, record: InventoryRecord): void {
  const prefix = `packs/${ATLAS_PACK}/${ATLAS_VERSION}/extracted/rendered/`;
  const atlas =
    (record.kind === 'asset' &&
      record.path.startsWith(prefix) &&
      isAtlasRenderedPath(`rendered/${record.path.slice(prefix.length)}`)) ||
    (record.kind === 'card' && record.cardId !== undefined && atlasRowId(record.cardId) !== undefined);
  const stored: InventoryRecord = {
    ...record,
    path: inventoryPathHash(record.path),
    ...(atlas ? { atlas: true } : {}),
  };
  scan.records.set(`${stored.kind}\0${stored.path}\0${stored.sha256}\0${stored.cardId ?? ''}`, stored);
}

async function remember(scan: Scan, path: string): Promise<InventoryStamp> {
  const stamp = await inventoryStamp(scan.root, path);
  const before = scan.stamps.get(path);
  if (before && !sameStamp(before, stamp)) throw new Error('library changed during inventory scan');
  scan.stamps.set(path, stamp);
  return stamp;
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

function isPayload(path: string): boolean {
  const parts = path.split('/');
  const name = basename(path);
  if (parts.includes('extracted') || parts.includes('originals')) return true;
  return (
    !path.startsWith('private/hash-manifests/') &&
    name !== 'catalog.json' &&
    name !== 'pack.json' &&
    name !== 'hash-manifest.txt' &&
    !name.endsWith('.card.json')
  );
}

function manifestPath(path: string, name: string): string {
  if (
    name.startsWith('/') ||
    name.includes('\\') ||
    name.includes('\0') ||
    name !== posix.normalize(name) ||
    name.split('/').some((part) => part === '..' || part === '.')
  ) {
    throw new Error('invalid library manifest path');
  }
  const parts = path.split('/');
  if (parts.length === 4 && collectionTops.includes(parts[0]!) && parts[3] === 'hash-manifest.txt') {
    return `${parts[0]}/${parts[1]}/${parts[2]}/extracted/${name}`;
  }
  return `@manifest/${encodeURIComponent(path)}/${encodeURIComponent(name)}`;
}

async function manifest(scan: Scan, path: string): Promise<void> {
  if (scan.manifests.has(path)) return;
  scan.manifests.add(path);
  const content = await readFile(join(scan.root, path), 'utf8');
  for (const line of content.split(/\r?\n/u)) {
    if (!line) continue;
    const match = linePattern.exec(line);
    if (!match) throw new Error('invalid library hash manifest');
    add(scan, { kind: 'asset', path: manifestPath(path, match[3]!), sha256: match[1]! });
  }
}

/** Read the file only when the last scan did not see it as it is now. */
async function fileDigest(scan: Scan, path: string, stamp: InventoryStamp): Promise<string> {
  const prior = scan.prior.get(path);
  stamp.sha256 = prior?.sha256 && sameStamp(stamp, prior) ? prior.sha256 : await sha256(join(scan.root, path));
  return stamp.sha256;
}

async function file(scan: Scan, path: string, forceManifest = false): Promise<void> {
  const before = await remember(scan, path);
  const digest = await fileDigest(scan, path, before);
  add(scan, { path, sha256: digest, kind: isPayload(path) && !forceManifest ? 'asset' : 'metadata' });
  if (forceManifest || path.endsWith('/hash-manifest.txt') || path.startsWith('private/hash-manifests/')) {
    await manifest(scan, path);
  }
  if (path.endsWith('.card.json') && !isPayload(path)) {
    const card = inventoryCard(await readFile(join(scan.root, path), 'utf8'), path);
    for (const sha256 of card.hashes)
      add(scan, {
        kind: 'card',
        path: `@card/${encodeURIComponent(path)}`,
        sha256,
        ...(card.atlasId ? { cardId: card.atlasId } : {}),
      });
    if (card.manifest) await customManifest(scan, card.manifest);
  }
  if (!sameStamp(before, await inventoryStamp(scan.root, path)))
    throw new Error('library changed during inventory scan');
}

async function directory(scan: Scan, path: string, optional = false): Promise<void> {
  try {
    const before = await remember(scan, path);
    const entries = await readdir(join(scan.root, path), { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const child = `${path}/${entry.name}`;
      if (entry.isDirectory()) await directory(scan, child);
      else if (entry.isFile()) await file(scan, child);
      else throw new Error('library contains a symbolic link or unsupported file');
    }
    if (!sameStamp(before, await inventoryStamp(scan.root, path)))
      throw new Error('library changed during inventory scan');
  } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return;
    const [top, pack] = path.split('/');
    throw inPack(error, collectionTops.includes(top!) ? pack : undefined);
  }
}

async function customManifest(scan: Scan, path: string): Promise<void> {
  if (
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    path !== posix.normalize(path) ||
    path.split('/').some((part) => part === '..' || part === '.')
  ) {
    throw new Error('invalid library manifest path');
  }
  const parents: string[] = [];
  for (let parent = dirname(path); parent !== '.'; parent = dirname(parent)) parents.unshift(parent);
  for (const parent of parents) await remember(scan, parent);
  if (!scan.stamps.has(path)) await file(scan, path, true);
  else await manifest(scan, path);
}

/** The library packs that hold these assets, sorted. A t3 id names the game's own work, which is in no pack. */
export const packsOf = (ids: Iterable<string>): string[] =>
  [...new Set([...ids].flatMap((id) => (/^t[12]:/u.test(id) ? (packOf(id) ?? []) : [])))].sort();

export type PackProgress = { pack: string; index: number; total: number };

async function scanPack(scan: Scan, pack: string): Promise<void> {
  await validateCatalogue(scan.root, new Set([pack]));
  for (const top of tops) await directory(scan, `${top}/${pack}`, true);
  if (!collectionTops.some((top) => scan.stamps.has(`${top}/${pack}`)))
    throw inPack(new Error('library does not hold this pack'), pack);
}

/** Capture hashes only, of `packs` and those of the sources; no asset bytes or host metadata are serialized. */
export async function scanInventory(
  root: string,
  sourceIds: readonly string[],
  packs: readonly string[],
  prior: readonly InventoryStamp[] = [],
  onPack?: (progress: PackProgress) => void,
): Promise<{
  packs: string[];
  records: InventoryRecord[];
  sources: Source[];
  stamps: InventoryStamp[];
}> {
  const scan: Scan = {
    root,
    records: new Map(),
    stamps: new Map(),
    manifests: new Set(),
    prior: new Map(prior.map((stamp) => [stamp.path, stamp])),
  };
  await remember(scan, '');
  // A cached result is stale once these change, but they name every pack, so none of them goes into the records.
  await fileDigest(scan, 'catalog.json', await remember(scan, 'catalog.json'));
  for (const top of tops) {
    await remember(scan, top).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  await validateCatalogue(root, new Set());
  const sources = [...(await verifiedAssetSources(root, sourceIds)).values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  // Recorded ancestors are part of the game too, and only the cards say which packs they are in.
  const used = [...new Set([...packs, ...packsOf([...sourceIds, ...sources.map(({ id }) => id)])])].sort();
  for (const [at, pack] of used.entries()) {
    onPack?.({ pack, index: at + 1, total: used.length });
    await scanPack(scan, pack);
  }
  const stamps = [...scan.stamps.values()];
  if (!(await inventoryStampsCurrent(root, stamps))) throw new Error('library changed during inventory scan');
  const records = [...scan.records.values()].sort((a, b) => {
    const left = `${a.path}\0${a.kind}\0${a.sha256}\0${a.cardId ?? ''}`;
    const right = `${b.path}\0${b.kind}\0${b.sha256}\0${b.cardId ?? ''}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return { packs: used, records, sources, stamps };
}

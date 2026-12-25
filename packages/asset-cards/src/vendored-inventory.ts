import { createReadStream, lstatSync } from 'node:fs';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { setImmediate as nextTurn } from 'node:timers/promises';

import { validateCard, type LockEntry } from '@ogm/contracts';

import { ATLAS_PACK, ATLAS_VERSION, atlasRowId, isAtlasDatabasePath, isAtlasRenderedPath } from './atlas-identity.js';
import { loadIndex, parseCardFiles } from './build.js';
import { scanLibrary } from './library-scan.js';
import { rightsForCard } from './lock-entry.js';

const LINE = /^([0-9a-f]{64}) {2}([0-9]+) {2}([^\n]+)$/;

function libraryPath(root: string, key: string): string | null {
  const path = resolve(root, key);
  const inside = relative(root, path);
  return inside && inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside) ? path : null;
}

async function resolveContainedPath(root: string, path: string): Promise<string | null> {
  const [realRoot, realPath] = await Promise.all([realpath(root), realpath(path)]);
  return libraryPath(realRoot, realPath);
}

async function directories(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((entry) => {
        if (entry.isSymbolicLink()) throw new Error('library contains a symbolic link');
        return entry.isDirectory();
      })
      .map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

type AtlasExceptions = { paths: Map<string, Set<string>>; cards: Set<string> };

function atlasExceptions(root: string, entries: readonly LockEntry[]): AtlasExceptions {
  const paths = new Map<string, Set<string>>();
  const cards = new Set<string>();
  const notAtlas = new Set<string>();
  for (const entry of entries) {
    const row = atlasRowId(entry.id);
    for (const file of [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]) {
      const name = basename(file.path);
      if (row === undefined || ![`${row}.png`, `${row}@2x.png`, `${row}@4x.png`].includes(name)) {
        notAtlas.add(file.sha256);
        continue;
      }
      const known = paths.get(file.sha256) ?? new Set<string>();
      known.add(join(root, 'packs', ATLAS_PACK, ATLAS_VERSION, 'extracted', 'rendered', name));
      paths.set(file.sha256, known);
      cards.add(`${entry.id}\0${file.sha256}`);
    }
  }
  for (const hash of notAtlas) {
    paths.delete(hash);
    for (const key of cards) if (key.endsWith(`\0${hash}`)) cards.delete(key);
  }
  return { paths, cards };
}

async function readManifest(
  path: string,
  hashes: ReadonlySet<string>,
  matches: Set<string>,
  allowed: AtlasExceptions,
  extracted?: string,
): Promise<void> {
  try {
    const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
    for await (const line of lines) {
      const match = LINE.exec(line);
      if (!match && line.trim()) throw new Error('invalid library hash manifest');
      if (
        match &&
        hashes.has(match[1]!) &&
        (!extracted || !allowed.paths.get(match[1]!)?.has(join(extracted, match[3]!)))
      ) {
        matches.add(match[1]!);
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function manifestMatches(
  root: string,
  hashes: ReadonlySet<string>,
  matches: Set<string>,
  allowed: AtlasExceptions,
): Promise<void> {
  const privatePath = join(root, 'private/hash-manifests');
  const privateFiles = await readdir(privatePath, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const file of privateFiles) {
    if (matches.size === hashes.size) return;
    if (file.isSymbolicLink()) throw new Error('library contains a symbolic link');
    if (file.isFile()) await readManifest(join(privatePath, file.name), hashes, matches, allowed);
  }
  for (const top of ['packs', 'sets', 'inspiration']) {
    const topPath = join(root, top);
    for (const pack of await directories(topPath)) {
      const packPath = join(topPath, pack);
      for (const version of await directories(packPath)) {
        if (matches.size === hashes.size) return;
        await readManifest(
          join(packPath, version, 'hash-manifest.txt'),
          hashes,
          matches,
          allowed,
          join(packPath, version, 'extracted'),
        );
      }
    }
  }
}

/** Record which pack a failure belongs to, keeping the error and its code as they are. */
export function inPack(error: unknown, pack: string | undefined): unknown {
  if (pack && error instanceof Error && !('pack' in error)) Object.assign(error, { pack });
  return error;
}

const namingPack = (pack: string, check: Promise<void>) =>
  check.catch((error: unknown) => {
    throw inPack(error, pack);
  });

/**
 * Validate the catalogue's shape for every collection, and file completeness only for the packs in `packs` when given:
 * a game's check covers the packs it ships, so an unrelated pack with a stale count never blocks it.
 */
export async function validateCatalogue(
  root: string,
  packs?: ReadonlySet<string>,
  /** Also refuse an uncatalogued folder outside `packs`. Dot folders are mounts and unfinished imports. */
  everyFolder = false,
): Promise<void> {
  const value: unknown = JSON.parse(await readFile(join(root, 'catalog.json'), 'utf8'));
  if (
    !value ||
    typeof value !== 'object' ||
    !('packs' in value) ||
    !Array.isArray(value.packs) ||
    !('inspiration' in value) ||
    !Array.isArray(value.inspiration)
  ) {
    throw new Error('invalid library catalogue');
  }
  const declared = new Set<string>();
  for (const pack of value.packs) {
    if (!pack || typeof pack.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(pack.id)) {
      throw new Error('invalid library pack');
    }
    if (declared.has(pack.id)) throw new Error('duplicate library pack');
    declared.add(pack.id);
    const version = pack.version;
    if (typeof version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(version)) {
      throw new Error('invalid library pack version');
    }
    if (!Number.isSafeInteger(pack.files) || pack.files < 0) throw new Error('library pack has no file inventory');
    if (!packs || packs.has(pack.id)) await namingPack(pack.id, validateVersions(root, pack.id, version, pack.files));
  }
  await requireDeclared(root, 'packs', 'pack.json', declared, packs, everyFolder);
  const inspirationIds = new Set<string>();
  for (const item of value.inspiration) {
    if (!item || typeof item.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(item.id)) {
      throw new Error('invalid inspiration collection');
    }
    if (inspirationIds.has(item.id)) throw new Error('duplicate inspiration collection');
    inspirationIds.add(item.id);
    if (!packs || packs.has(item.id)) await namingPack(item.id, validateInspiration(root, item.id));
  }
  await requireDeclared(root, 'inspiration', 'collection.card.json', inspirationIds, packs, everyFolder);
}

async function requireDeclared(
  root: string,
  top: string,
  metadata: string,
  declared: Set<string>,
  packs?: ReadonlySet<string>,
  everyFolder = false,
): Promise<void> {
  const parent = join(root, top);
  for (const name of await directories(parent)) {
    const unused = packs && !packs.has(name);
    if (unused && (!everyFolder || name.startsWith('.') || declared.has(name))) continue;
    await namingPack(name, requireCollection(join(parent, name, metadata), declared.has(name)));
  }
}

async function requireCollection(metadata: string, declared: boolean): Promise<void> {
  if (!declared) throw new Error('library catalogue omits a collection');
  if (!(await lstat(metadata)).isFile()) throw new Error('library collection metadata is missing');
}

async function validateVersions(root: string, id: string, current: string, expected: number): Promise<void> {
  const packRoot = join(root, 'packs', id);
  const manifest: unknown = JSON.parse(await readFile(join(packRoot, 'pack.json'), 'utf8'));
  if (
    !manifest ||
    typeof manifest !== 'object' ||
    !('id' in manifest) ||
    manifest.id !== id ||
    !('current' in manifest) ||
    manifest.current !== current ||
    !('versions' in manifest) ||
    !manifest.versions ||
    typeof manifest.versions !== 'object'
  ) {
    throw new Error('invalid library pack metadata');
  }
  const versions = Object.entries(manifest.versions);
  if (!versions.some(([version]) => version === current)) throw new Error('library current version is missing');
  for (const [version, details] of versions) {
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(version) ||
      !details ||
      typeof details !== 'object' ||
      !('extracted_files' in details) ||
      !Number.isSafeInteger(details.extracted_files) ||
      (details.extracted_files as number) < 0
    ) {
      throw new Error('invalid library pack version metadata');
    }
    const count = details.extracted_files as number;
    if (version === current && count !== expected) throw new Error('library catalogue is stale');
    await validatePack(join(packRoot, version), count, id === ATLAS_PACK && version === ATLAS_VERSION);
  }
}

async function validateInspiration(root: string, id: string): Promise<void> {
  const cardPath = join(root, 'inspiration', id, 'collection.card.json');
  const parsed = validateCard(JSON.parse(await readFile(cardPath, 'utf8')) as unknown);
  if (!parsed.ok || parsed.card.card_type !== 'collection' || !parsed.card.id.includes(`:${id}@`)) {
    throw new Error('inspiration collection is invalid');
  }
  const key = parsed.card.collection_info?.hash_manifest;
  const path = key && libraryPath(root, key);
  if (!path) throw new Error('inspiration collection has no complete inventory');
  const contained = await resolveContainedPath(root, path);
  if (!contained || !(await lstat(contained)).isFile()) throw new Error('inspiration inventory is unavailable');
  const lines = (await readFile(contained, 'utf8')).split(/\r?\n/u).filter(Boolean);
  if (lines.some((line) => !LINE.test(line))) throw new Error('invalid inspiration hash manifest');
  const expected = parsed.card.collection_info?.files_total;
  if (expected !== undefined && expected > 0 && lines.length !== expected) {
    throw new Error('inspiration inventory is incomplete');
  }
}

async function validatePack(root: string, expected: number, atlas: boolean): Promise<void> {
  const extracted = join(root, 'extracted');
  if (!(await lstat(extracted)).isDirectory()) throw new Error('library extraction unavailable');
  let manifest: string;
  try {
    manifest = await readFile(join(root, 'hash-manifest.txt'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    if ((await countFiles(extracted, atlas)) !== expected)
      throw new Error('library extraction is incomplete', { cause: error });
    return;
  }
  const lines = manifest.split(/\r?\n/u).filter(Boolean);
  if (lines.length !== expected) throw new Error('library inventory is incomplete');
  const seen = new Set<string>();
  for (const line of lines) {
    const match = LINE.exec(line);
    if (!match) throw new Error('invalid library hash manifest');
    const name = match[3]!;
    if (name !== posix.normalize(name) || name.startsWith('/') || name.split('/').includes('..') || seen.has(name)) {
      throw new Error('invalid library inventory path');
    }
    seen.add(name);
    // Direct calls, and a turn for everything else per file: awaiting each call took minutes on a busy host (#3417).
    await nextTurn();
    let current = extracted;
    for (const segment of name.split('/')) {
      current = join(current, segment);
      if (lstatSync(current).isSymbolicLink()) throw new Error('library contains a symbolic link');
    }
    const info = lstatSync(current);
    if (!info.isFile() || info.size !== Number(match[2])) throw new Error('library inventory is incomplete');
  }
}

async function countFiles(root: string, atlas: boolean, prefix = ''): Promise<number> {
  let count = 0;
  for (const item of await readdir(root, { withFileTypes: true })) {
    if (item.isSymbolicLink()) throw new Error('library contains a symbolic link');
    const path = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) count += await countFiles(join(root, item.name), atlas, path);
    else if (item.isFile()) {
      if (!(atlas && (isAtlasRenderedPath(path) || isAtlasDatabasePath(path)))) count++;
    } else throw new Error('library contains an unsupported file');
  }
  return count;
}

/** Check complete host inventory, including uncarded or newly added files absent from imported manifests. */
export async function libraryMatches(
  root: string,
  hashes: ReadonlySet<string>,
  sizes?: ReadonlySet<number>,
  atlasEntries: readonly LockEntry[] = [],
  packs?: ReadonlySet<string>,
): Promise<Set<string>> {
  await readdir(root);
  const matches = new Set<string>();
  const allowed = atlasExceptions(root, atlasEntries);
  await manifestMatches(root, hashes, matches, allowed);
  if (matches.size === hashes.size) return matches;
  const scan = await scanLibrary(root, hashes, sizes);
  for (const { path, sha256 } of scan.files) if (!allowed.paths.get(sha256)?.has(path)) matches.add(sha256);
  if (matches.size === hashes.size) return matches;
  await validateCatalogue(root, packs);
  // Read as the card index reads them, which leaves out invalid cards.
  const { valid: cards, roots } = await parseCardFiles(root, scan.cards);
  for (const collection of cards) {
    const key = collection.card_type === 'collection' ? collection.collection_info?.hash_manifest : undefined;
    if (!key) continue;
    const path = libraryPath(root, key);
    if (!path) throw new Error('invalid library hash manifest path');
    let contained: string | null;
    try {
      contained = await resolveContainedPath(root, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    if (!contained) throw new Error('library hash manifest escapes the library');
    const version = collection.collection_info?.version;
    const folder = version ? join(root, roots.get(collection)!, version) : undefined;
    await readManifest(
      contained,
      hashes,
      matches,
      allowed,
      folder && join(folder, 'hash-manifest.txt') === contained ? join(folder, 'extracted') : undefined,
    );
  }
  for (const card of cards) {
    for (const file of card.source?.files ?? []) {
      const sha256 = file.sha256.replace(/^sha256:/, '');
      if (hashes.has(sha256) && !allowed.cards.has(`${card.id}\0${sha256}`)) matches.add(sha256);
    }
  }
  return matches;
}

/**
 * Of these hashes, the ones the library's own cards offer for free redistribution (#3660). At least one card names the
 * file, every card that does is usable and free, and the list of files that may not be redistributed lacks it.
 */
export async function freeLibraryHashes(root: string, hashes: ReadonlySet<string>): Promise<Set<string>> {
  const free = new Set<string>();
  const refused = new Set<string>();
  const blocklist = join(root, 'private/blocklist/redistribution-none.txt');
  await readManifest(blocklist, hashes, refused, { paths: new Map(), cards: new Set() });
  const { cards, collections } = await loadIndex(root);
  for (const card of cards) {
    const collection = card.collection === undefined ? card : collections[card.collection];
    const usable = [card.status, collection?.status ?? 'rejected'].every(
      (status) => status !== 'quarantined' && status !== 'rejected',
    );
    const offered = usable && rightsForCard(card, collections).redistribution === 'free';
    for (const file of card.source?.files ?? []) (offered ? free : refused).add(file.sha256.replace(/^sha256:/, ''));
  }
  return new Set([...hashes].filter((hash) => free.has(hash) && !refused.has(hash)));
}

export type LibraryVerification = Readonly<{
  status(hash: string, id?: string, bytes?: number): 'safe' | 'library' | 'unverified';
}>;
const issuedVerifications = new WeakSet<LibraryVerification>();

/** A proof covers only the exact hashes checked against this host inventory. */
export async function verifyLibraryHashes(
  root: string,
  hashes: ReadonlySet<string>,
  sizes?: ReadonlySet<number>,
  atlasEntries: readonly LockEntry[] = [],
  packs?: ReadonlySet<string>,
): Promise<LibraryVerification> {
  const matches = await libraryMatches(root, hashes, sizes, atlasEntries, packs);
  return issueLibraryVerification(hashes, sizes, atlasEntries, matches);
}

/** Issue an immutable proof for hashes already checked by a validated inventory. */
export function issueLibraryVerification(
  hashes: ReadonlySet<string>,
  sizes: ReadonlySet<number> | undefined,
  atlasEntries: readonly LockEntry[],
  matches: ReadonlySet<string>,
): LibraryVerification {
  const checked = new Set(hashes);
  const checkedSizes = sizes ? new Set(sizes) : undefined;
  const matched = new Set(matches);
  const atlas = atlasExceptions('/', atlasEntries);
  const proof: LibraryVerification = Object.freeze({
    status(hash: string, id?: string, bytes?: number) {
      if (!checked.has(hash)) return 'unverified';
      if (checkedSizes && (bytes === undefined || !checkedSizes.has(bytes))) return 'unverified';
      if (matched.has(hash)) return 'library';
      if (atlas.paths.has(hash) && (!id || !atlas.cards.has(`${id}\0${hash}`))) return 'unverified';
      return 'safe';
    },
  });
  issuedVerifications.add(proof);
  return proof;
}

export function libraryHashStatus(
  proof: LibraryVerification | undefined,
  hash: string,
  id?: string,
  bytes?: number,
): 'safe' | 'library' | 'unverified' {
  return proof && issuedVerifications.has(proof) ? proof.status(hash, id, bytes) : 'unverified';
}

import { readFileSync } from 'node:fs';
import { readdir, realpath, rename, stat, unlink, utimes } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, relative } from 'node:path';
import process from 'node:process';
import { setImmediate as nextTurn } from 'node:timers/promises';

import { checkDocuments, validateCard, type AssetCard } from '@ogm/contracts';

import { readIndexJson, writeIndexJson } from './index-json.js';
import {
  buildInfo,
  identityOf,
  publishedIdentity,
  publishedIndexStarted,
  readBuildInfo,
  restampIdIndex,
  sameIdentity,
  sourceDigest,
  writeIdIndex,
  type BuildInfo,
  type CardSource as SampledSource,
  type Identity,
} from './id-index.js';
import { refreshIndex } from './index-refresh.js';
import { captureStamps, type LibraryStamps } from './index-stamps.js';
import { CARD_INDEX_VERSION, INDEX_PATH } from './index-constants.js';
import { newerEquivalent } from './index-equivalent.js';
import { ensureIndexDirectory, lockIndex } from './index-lock.js';
import { carryPreviewBlobs, previewBlobsOf, readPreviewBlobs } from './preview-blobs.js';
import { resolve } from './resolve.js';
import { SoundSetCardSchema, type SoundSetCard } from './sound-set.js';
import type { CardIndex, IndexError, ResolvedCard } from './types.js';

export { CARD_INDEX_VERSION, INDEX_PATH } from './index-constants.js';
const TOPS = ['packs', 'inspiration', 'sets'];
const INDEX_IGNORE = '.indexignore';
const PACK_ID = /^[a-z0-9][a-z0-9-]*$/;

async function entries(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return [];
    throw error;
  }
}

async function cardFilesFor(root: string, top: string, id: string): Promise<string[]> {
  const files: string[] = [];
  const base = join(root, top, id);
  if ((await entries(base)).includes('collection.card.json')) files.push(join(base, 'collection.card.json'));
  if ((await entries(join(base, 'cards'))).includes(INDEX_IGNORE)) return files;
  let nested: string[];
  try {
    nested = await readdir(join(base, 'cards'), { recursive: true });
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return files;
    throw error;
  }
  for (const file of nested.filter((name) => name.endsWith('.card.json')).sort()) {
    files.push(join(base, 'cards', file));
  }
  return files;
}

/** Card files: `<top>/<id>/collection.card.json` and `<top>/<id>/cards/**\/*.card.json`; extracted trees are never walked. */
export async function* cardFileGroups(root: string): AsyncGenerator<string[]> {
  for (const top of TOPS) {
    const ids = (await entries(join(root, top))).sort();
    for (let at = 0; at < ids.length; at += 32) {
      const groups = await Promise.all(ids.slice(at, at + 32).map((id) => cardFilesFor(root, top, id)));
      for (const group of groups) yield group;
    }
  }
}

export async function cardFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  for await (const group of cardFileGroups(root)) files.push(...group);
  return files;
}

type Parsed = {
  valid: AssetCard[];
  soundSets: SoundSetCard[];
  errors: IndexError[];
  /** Pack key (`<top>/<id>`) and sampled source of each valid card. */
  roots: WeakMap<AssetCard, string>;
  sources: WeakMap<AssetCard, SampledSource>;
  soundSetPacks: string[];
};

export type CardSource = { path: string; sha256: string };

function packKey(path: string): string {
  return path.split(/[\\/]/).slice(0, 2).join('/');
}

/** Parse and validate card files in order, without resolving them against their collections. */
export async function parseCardFiles(root: string, files: readonly string[]): Promise<Parsed> {
  const parsed: Parsed = {
    valid: [],
    soundSets: [],
    errors: [],
    roots: new WeakMap(),
    sources: new WeakMap(),
    soundSetPacks: [],
  };
  for (const file of files) {
    // A direct read, then a turn for everything else: awaiting each read took minutes on a busy host (#3417).
    await nextTurn();
    const contents = readFileSync(file, 'utf8');
    const path = relative(root, file);
    let doc: unknown;
    try {
      doc = JSON.parse(contents);
    } catch (error) {
      parsed.errors.push({
        path,
        errors: [`unreadable JSON: ${error instanceof Error ? error.message : String(error)}`],
      });
      continue;
    }
    if (typeof doc === 'object' && doc !== null && 'schema' in doc && doc.schema === 'ogm.sound-set-card/1.0') {
      const result = SoundSetCardSchema.safeParse(doc);
      if (result.success) {
        parsed.soundSets.push(result.data);
        parsed.soundSetPacks.push(packKey(path));
      } else
        parsed.errors.push({
          path,
          errors: result.error.issues.map((issue) => `${issue.path.join('/') || '/'} ${issue.message}`),
        });
      continue;
    }
    const result = validateCard(doc);
    if (result.ok) {
      parsed.valid.push(result.card);
      parsed.roots.set(result.card, packKey(path));
      parsed.sources.set(result.card, { path, digest: sourceDigest(contents) });
    } else parsed.errors.push({ path, errors: result.errors });
  }
  return parsed;
}

/** Per-pack newest vocab and referenced collection ids, over valid cards (resolved or not). */
export function packFacts(parsed: Parsed): BuildInfo['packs'] {
  const packs: BuildInfo['packs'] = {};
  const refs = new Map<string, Set<string>>();
  for (const card of parsed.valid) {
    const key = parsed.roots.get(card)!;
    const pack = (packs[key] ??= { vocab: '', refs: [] });
    if (card.vocab > pack.vocab) pack.vocab = card.vocab;
    if (card.card_type === 'asset' && card.collection) {
      if (!refs.has(key)) refs.set(key, new Set());
      refs.get(key)!.add(card.collection);
    }
  }
  for (const [key, ids] of refs) packs[key]!.refs = [...ids].sort();
  return packs;
}

export async function buildFromFiles(
  root: string,
  files: readonly string[],
  stamps?: LibraryStamps,
  sources?: Map<ResolvedCard, CardSource>,
): Promise<CardIndex> {
  const parsed = await parseCardFiles(root, files);
  const { errors } = parsed;
  const readErrors = errors.length;
  const { cards, collections, vocab, resolved, failed } = await resolveIndexCards(parsed.valid, parsed.roots, errors);
  if (sources) {
    cards.forEach((card, index) => {
      const { path, digest } = parsed.sources.get(resolved[index]!)!;
      sources.set(card, { path, sha256: digest });
    });
  }
  const index: CardIndex = {
    version: CARD_INDEX_VERSION,
    built: new Date().toISOString(),
    vocab,
    cards,
    collections,
    soundSets: parsed.soundSets,
    errors,
    inputs: files.map((file) => relative(root, file)),
  };
  if (stamps)
    buildInfo.set(index, {
      stamps,
      packs: packFacts(parsed),
      sources: resolved.map((card) => parsed.sources.get(card)!),
      errorPacks: [
        ...errors.slice(0, readErrors).map((error) => packKey(error.path)),
        ...failed.map((card) => parsed.roots.get(card)!),
      ],
      soundSetPacks: parsed.soundSetPacks,
    });
  return index;
}

/** Resolve validated cards in batches so a large rebuild does not monopolize the API. */
export async function resolveIndexCards(valid: AssetCard[], roots: WeakMap<AssetCard, string>, errors: IndexError[]) {
  const raw: Record<string, AssetCard> = {};
  let processed = 0;
  let vocab = '';
  for (const card of valid) {
    if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    if (card.card_type === 'collection') raw[card.id] = card;
    if (card.vocab > vocab) vocab = card.vocab;
  }

  const cards: ResolvedCard[] = [];
  const collections: Record<string, ResolvedCard> = {};
  /** The source card of each entry in `cards`, and of each resolve error appended to `errors`. */
  const resolvedFrom: AssetCard[] = [];
  const failed: AssetCard[] = [];
  for (const card of valid) {
    if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    let resolved: ResolvedCard;
    try {
      resolved = { ...resolve(card, raw), library_root: roots.get(card) };
    } catch (error) {
      errors.push({ path: card.id, errors: [error instanceof Error ? error.message : String(error)] });
      failed.push(card);
      continue;
    }
    cards.push(resolved);
    resolvedFrom.push(card);
    if (card.card_type === 'collection') collections[card.id] = resolved;
  }

  return { cards, collections, vocab, resolved: resolvedFrom, failed };
}

export async function buildIndex(root: string): Promise<CardIndex> {
  // Stamped before listing, so a change made while the files are read shows as a changed pack next time.
  const stamps = await captureStamps(root);
  return buildFromFiles(root, await cardFiles(root), stamps);
}

/** Resolve only named packs, without reading or writing the library-wide index. Invalid/path-like ids are ignored. */
export async function buildPackIndex(
  root: string,
  packIds: readonly string[],
  {
    includeInspiration = false,
    sources,
  }: { includeInspiration?: boolean; sources?: Map<ResolvedCard, CardSource> } = {},
): Promise<CardIndex> {
  const tops = includeInspiration ? TOPS : ['packs', 'sets'];
  return buildFromFiles(root, await packCardFiles(root, packIds, tops), undefined, sources);
}

export async function packCardFiles(root: string, packIds: readonly string[], tops = TOPS): Promise<string[]> {
  const files: string[] = [];
  for (const id of [...new Set(packIds)].filter((candidate) => PACK_ID.test(candidate)).sort())
    for (const top of tops) files.push(...(await cardFilesFor(root, top, id)));
  return files;
}

/** Find the source document and freshly resolved rights for an inspiration card that will be edited. */
export async function loadInspirationCard(root: string, id: string) {
  const pack = /^t[123]:([a-z0-9][a-z0-9-]*)\//.exec(id)?.[1];
  if (!pack) return null;
  const parsed = await parseCardFiles(root, await cardFilesFor(root, 'inspiration', pack));
  const matches = parsed.valid.filter((card) => card.card_type === 'asset' && card.id === id);
  if (matches.length !== 1) return null;
  const raw = matches[0]!;
  const parents = parsed.valid.filter((card) => card.card_type === 'collection' && card.id === raw.collection);
  const parent = parents[0];
  const collectionKey = join('inspiration', pack, 'collection.card.json');
  const collectionPath = join(root, collectionKey);
  if (!parent || parents.length !== 1 || parsed.sources.get(parent)?.path !== collectionKey) return null;
  if ((await realpath(collectionPath)) !== collectionPath) return null;
  if (parent.status === 'quarantined' || parent.status === 'rejected')
    throw new Error(`map collection "${parent.id}" is ${parent.status}`);
  const path = join(root, parsed.sources.get(raw)!.path);
  const invalidRights = checkDocuments([
    { file: collectionPath, doc: parent },
    { file: path, doc: raw },
  ]).results.find(
    (result) => ['rights=basis', 'no-model-rights', 'processing-rule'].includes(result.check) && !result.ok,
  );
  if (invalidRights) throw new Error(`invalid map rights: ${invalidRights.check}`);
  return { path, raw, card: resolve(raw, { [parent.id]: parent }), collectionPath, parent };
}

/**
 * Write the index atomically, then its sidecar when the index carries build facts. `sampledAt` backdates the file to
 * when its inputs were sampled, so a card changed after that still reads as newer than the index.
 */
export async function writeIndex(
  root: string,
  index: CardIndex,
  started?: number,
  sampledAt?: number,
): Promise<string> {
  const release = await lockIndex(root);
  if (!release) throw new Error('could not acquire the card index publication lock');
  try {
    return await publishIndex(root, index, started, sampledAt);
  } finally {
    await release();
  }
}

async function publishIndex(root: string, index: CardIndex, started?: number, sampledAt?: number): Promise<string> {
  const path = join(root, INDEX_PATH);
  const directory = ensureIndexDirectory(root);
  const temporary = join(directory, `.cards.index.${process.pid}.${randomUUID()}.tmp`);
  const info = buildInfo.get(index);
  if (info && started !== undefined && publishedIndexStarted(root) > started) {
    throw new Error('a newer card index build has already published');
  }
  try {
    // Equivalent resolved JSON can carry different source evidence. A build with source facts publishes both.
    if (!info && started !== undefined && (await newerEquivalent(path, temporary, index, started))) {
      const existing = identityOf(await stat(path));
      await unlink(temporary);
      publishedIdentity.set(index, existing);
      return path;
    }
    await unlink(temporary).catch(() => undefined);
    const offsets = await writeIndexJson(temporary, index);
    if (sampledAt !== undefined) await utimes(temporary, new Date(), new Date(sampledAt));
    const written = await stat(temporary);
    await rename(temporary, path);
    const published = await stat(path);
    if (published.dev !== written.dev || published.ino !== written.ino)
      throw new Error(`${INDEX_PATH} was replaced during publication`);
    const identity = identityOf(published);
    if (info) await writeIdIndex(root, index, info, offsets, identity, started ?? Date.now());
    publishedIdentity.set(index, identity);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  return path;
}

type Examined = {
  index: CardIndex;
  identity: Identity;
  /** Packs (`<top>/<id>`) whose files differ from the index; 'all' when it predates recorded inputs. */
  changed: string[] | 'all';
  /** Current card files by pack, in index order. */
  groups: Array<[string, string[]]>;
  /** Taken before the files were checked; the sidecar of an index built from them. */
  stamps: LibraryStamps;
  sampledAt: number;
};

/** Read the saved index and find which packs changed since it was written; null when it is missing or unusable. */
async function examine(root: string): Promise<Examined | null> {
  // Kernel file times lag the wall clock by up to a scheduler tick; the margin keeps an edit made while sampling newer.
  const sampledAt = Date.now() - 100;
  const stamps = await captureStamps(root);
  let index: CardIndex;
  let identity: Identity;
  try {
    const path = join(root, INDEX_PATH);
    const before = await stat(path);
    const parsed = (await readIndexJson(path)) as Partial<CardIndex>;
    const after = await stat(path);
    // An atomic index replacement during worker parsing must not make old data appear fresh.
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    )
      return null;
    if (
      parsed.version !== CARD_INDEX_VERSION ||
      !Array.isArray(parsed.cards) ||
      typeof parsed.collections !== 'object' ||
      parsed.collections === null ||
      !Array.isArray(parsed.soundSets) ||
      !Array.isArray(parsed.errors) ||
      (parsed.inputs !== undefined && !Array.isArray(parsed.inputs))
    ) {
      return null;
    }
    index = parsed as CardIndex;
    identity = identityOf(after);
  } catch {
    return null;
  }
  const built = identity.mtimeMs;
  const changed = new Set<string>();
  for (const top of TOPS) {
    const ids = await entries(join(root, top));
    for (let at = 0; at < ids.length; at += 32) {
      const batch = ids.slice(at, at + 32);
      const timestamps = await Promise.all(
        batch.map(async (id) => {
          try {
            return (await stat(join(root, top, id, 'cards'))).mtimeMs;
          } catch {
            return 0;
          }
        }),
      );
      batch.forEach((id, position) => timestamps[position]! > built && changed.add(`${top}/${id}`));
    }
  }
  const groups: Examined['groups'] = [];
  for await (const group of cardFileGroups(root))
    if (group.length) groups.push([packKey(relative(root, group[0]!)), group]);
  // A count alone cannot prove that an older cache describes the same files.
  if (!index.inputs) return { index, identity, changed: 'all', groups, stamps, sampledAt };
  const previous = new Map<string, string[]>();
  for (const path of index.inputs) {
    const key = packKey(path);
    if (!previous.has(key)) previous.set(key, []);
    previous.get(key)!.push(path);
  }
  const current = new Map(groups.map(([key, files]) => [key, files.map((file) => relative(root, file))]));
  for (const key of new Set([...previous.keys(), ...current.keys()])) {
    const was = previous.get(key) ?? [];
    const now = current.get(key) ?? [];
    if (was.length !== now.length || was.some((path, position) => path !== now[position])) changed.add(key);
  }
  // Input order is part of the index (duplicate ids resolve to the last card), so packs must also appear in order.
  const kept = (from: Map<string, string[]>, other: Map<string, string[]>) =>
    [...from.keys()].filter((key) => other.has(key)).join('\n');
  if (kept(previous, current) !== kept(current, previous))
    return { index, identity, changed: 'all', groups, stamps, sampledAt };
  for (const [key, files] of groups) {
    if (changed.has(key)) continue;
    for (let at = 0; at < files.length; at += 32) {
      const timestamps = await Promise.all(files.slice(at, at + 32).map(async (file) => (await stat(file)).mtimeMs));
      if (timestamps.some((mtime) => mtime > built)) {
        changed.add(key);
        break;
      }
    }
  }
  return { index, identity, changed: [...changed], groups, stamps, sampledAt };
}

/** True when the index is missing, uses an older cache format, is malformed, or any card file is newer. */
export async function isStale(root: string): Promise<boolean> {
  return (await examine(root))?.changed.length !== 0;
}

/**
 * Read the index, refreshing it when missing or stale: only the packs that changed are re-read when the previous
 * index's sidecar allows it, otherwise the whole library is rebuilt. Read-only workers use the in-memory result.
 */
export async function loadIndex(root: string): Promise<CardIndex> {
  const seen = await examine(root);
  if (seen && seen.changed.length === 0) {
    // Every file was just checked, so the stamps taken before that check are safe for the fast readers.
    await restampIdIndex(root, seen.identity, seen.stamps);
    publishedIdentity.set(seen.index, seen.identity);
    return seen.index;
  }
  const release = await lockIndex(root);
  try {
    let base = seen;
    if (release) {
      // Another process may have refreshed the index while this one waited for the lock.
      const now = await stat(join(root, INDEX_PATH)).catch(() => undefined);
      if (!base || !now || !sameIdentity(identityOf(now), base.identity)) {
        base = await examine(root);
        if (base && base.changed.length === 0) {
          publishedIdentity.set(base.index, base.identity);
          return base.index;
        }
      }
    }
    const started = Date.now();
    const info = base && base.changed !== 'all' ? readBuildInfo(root, base.identity) : undefined;
    const refreshed =
      base && info && base.changed !== 'all'
        ? await refreshIndex(root, base.index, info, base.groups, base.changed, base.stamps)
        : undefined;
    // Card files never carry the imported thumbnails, so re-read packs take them from the previous index (#3653).
    const blobs = base ? previewBlobsOf(base.index.cards) : await readPreviewBlobs(root);
    const index = refreshed ?? (await buildIndex(root));
    carryPreviewBlobs(blobs, index);
    try {
      // The refresh already holds the same lock as the explicit index writer.
      if (release) await publishIndex(root, index, started, refreshed ? base!.sampledAt : undefined);
    } catch (error) {
      process.emitWarning(
        `asset card index is stale and could not be written; using a fresh in-memory index (${error instanceof Error ? error.message : String(error)})`,
        { code: 'OGM_ASSET_INDEX_READ_ONLY' },
      );
    }
    return index;
  } finally {
    await release?.();
  }
}

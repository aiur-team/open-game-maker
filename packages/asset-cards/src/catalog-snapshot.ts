import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, sep } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { ATLAS_COLLECTION_ID, cardById } from './atlas.js';
import { INDEX_PATH } from './index-constants.js';
import { cardsUnchanged, indexedCardSources, indexStampsCurrent } from './id-index.js';
import { catalogSearchState as state, searchCatalog, searchCatalogPage, searchTokens } from './catalog.js';
import type { CatalogAsset, CatalogIndex, CatalogQuery } from './catalog.js';
import type { CatalogKind } from './catalog-kind.js';
import { isPreviewKey } from './catalog-media.js';
import type { PreparedSearchRank } from './search.js';
import { TOOLS_PACK, TOOLS_PACK_MANIFEST } from './tools-pack.js';
import type { CardIndex, ResolvedCard } from './types.js';
import { USED_IN_PATH } from './used-in.js';
import { tagsOfPack } from './pack-tags.js';

/** The persisted search projection: rebuilt by `gm packs index`, or in the background once a search finds it stale. */
export const CATALOG_SNAPSHOT_PATH = join('index', 'catalog-search.sqlite');
/** Held by the detached rebuild a search starts, so concurrent searches never rebuild the snapshot twice. */
const REBUILD_LOCK = '.catalog-search.lock';
/** The last detached rebuild's error, removed when one succeeds. */
const REFRESH_LOG = join('index', '.catalog-search-refresh.log');
const SNAPSHOT_VERSION = '6'; // 6: lean rows carry audio genres (core #1693)
const TOOL_PROJECTION_VERSION = '4';
const TOOL_CARD_DIRECTORY = `${join('packs', TOOLS_PACK, 'cards')}${sep}`;
const TOPS = ['packs', 'inspiration', 'sets'];

type Dep = [path: string, mtimeMs: number, size: number];
type RowState = {
  status?: boolean;
  kinds?: CatalogKind[];
  allowedKinds?: CatalogKind[];
  set?: string;
  toolStyles?: readonly string[] | null;
  // Field tokens never hold spaces; one joined string per field parses far faster than a token array.
  rank?: Omit<PreparedSearchRank, 'names' | 'fields'> & { names: string[]; fields: [number, string][] };
};
type Row = { asset: CatalogAsset; state: RowState };
type FullRow = [keys: string[], rest: Record<string, unknown>, recoveredToolPreview?: string];
export type CatalogHit = { asset: CatalogAsset; card?: ResolvedCard; recoveredToolPreview?: string };

function recoveredToolPreview(catalogue: CatalogIndex, asset: CatalogAsset): string | undefined {
  if (asset.kind !== 'tool' || !asset.rights.uses.length) return;
  const previews = catalogue.recovered.get(asset.id)?.previews;
  return previews?.sheet ?? previews?.thumb;
}

const LEAN_REDUCED = ['tags', 'previews', 'usedIn', 'clips', 'pack'];
/** Only what filtering and ranking read; media, clips and the card load for the final page alone. */
function leanOf(asset: CatalogAsset): CatalogAsset {
  const { id, title, kind, cardType, kinds, pack, license, rights, aiGenerated, style, genres } = asset;
  return {
    id,
    title,
    kind,
    ...(cardType ? { cardType } : {}),
    ...(kinds ? { kinds } : {}),
    pack: { id: pack.id } as CatalogAsset['pack'],
    license,
    rights,
    aiGenerated,
    style,
    ...(genres ? { genres } : {}),
    tags: [],
    previews: {},
    usedIn: [],
    clips: [],
  };
}

/** Card files exactly as `cardFiles` lists them, read synchronously: 48k files cost under a second this way. */
function cardFilesSync(root: string): string[] {
  const list = (dir: string, recursive = false) => {
    try {
      return readdirSync(dir, { recursive }) as string[];
    } catch {
      return [];
    }
  };
  const files: string[] = [];
  for (const top of TOPS) {
    for (const id of list(join(root, top)).sort()) {
      const base = join(root, top, id);
      if (list(base).includes('collection.card.json')) files.push(join(top, id, 'collection.card.json'));
      const cards = join(base, 'cards');
      if (list(cards).includes('.indexignore')) continue;
      for (const name of list(cards, true)
        .filter((n) => n.endsWith('.card.json'))
        .sort())
        files.push(join(top, id, 'cards', name));
    }
  }
  return files;
}

function stamp(root: string, path: string): Dep {
  try {
    const info = statSync(join(root, path));
    return [path, info.mtimeMs, info.size];
  } catch {
    return [path, -1, -1];
  }
}

/** Inputs whose change invalidates the snapshot; uncarded extracted trees are versioned, so their roots suffice. */
function dependencies(root: string, catalogue: CatalogIndex, index: CardIndex): Set<string> {
  // Compatibility or status changes can make a previously filtered tool discoverable.
  const tools = index.cards.filter((card) => card.card_type === 'asset' && card.kind === 'tool');
  return new Set([
    'catalog.json',
    INDEX_PATH,
    USED_IN_PATH,
    TOOLS_PACK_MANIFEST,
    ...catalogue.packs.map((pack) => join('packs', pack.id, 'pack.json')),
    ...catalogue.uncardedRoots,
    ...indexedCardSources(root, tools),
    ...(index.inputs ?? []).filter((path) => path.startsWith(TOOL_CARD_DIRECTORY)),
    ...catalogue.toolRecoveryInputs,
  ]);
}

/**
 * Write the snapshot atomically beside the card index. `built` is when the caller started reading the inputs: an
 * input changed after it was read during the build, so the write is refused rather than stamped fresh (#1771 review).
 * Throws when the library is read-only or an input changed.
 */
export function writeCatalogSnapshot(root: string, catalogue: CatalogIndex, index: CardIndex, built: number): string {
  // The card index is derived and rewritten by this same build; card files themselves are checked against `built`.
  // `built` is whole milliseconds (Date.now()) while mtimes carry fractions, so an input written in the same millisecond
  // the build started in, just before it, would read as newer; compare at the clock's resolution instead (#2378).
  const deps = [...dependencies(root, catalogue, index)].map((path) => stamp(root, path));
  const changed = deps.find(([path, mtimeMs]) => path !== INDEX_PATH && Math.floor(mtimeMs) > built);
  if (changed) throw new Error(`${changed[0]} changed while the catalogue snapshot was being built`);
  const directory = join(root, 'index');
  mkdirSync(directory, { recursive: true });
  const target = join(root, CATALOG_SNAPSHOT_PATH);
  const temporary = join(directory, `.catalog-search.${process.pid}.${randomUUID()}.tmp`);
  const db = new DatabaseSync(temporary);
  try {
    db.exec(`PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE rows (
        position INTEGER PRIMARY KEY, collection INTEGER NOT NULL, status INTEGER NOT NULL, kind TEXT NOT NULL,
        lean TEXT NOT NULL);
      CREATE TABLE assets (position INTEGER PRIMARY KEY, rest TEXT NOT NULL);
      CREATE TABLE cards (id TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID;
      CREATE VIRTUAL TABLE words USING fts5(text, content='', detail=none);`);
    db.exec('BEGIN');
    const row = db.prepare('INSERT INTO rows (position, collection, status, kind, lean) VALUES (?, ?, ?, ?, ?)');
    const full = db.prepare('INSERT INTO assets (position, rest) VALUES (?, ?)');
    const word = db.prepare('INSERT INTO words (rowid, text) VALUES (?, ?)');
    const card = db.prepare('INSERT OR IGNORE INTO cards (id, data) VALUES (?, ?)');
    const assetIds = new Set(catalogue.assets.map((asset) => asset.id));
    for (const resolved of index.cards) if (assetIds.has(resolved.id)) card.run(resolved.id, JSON.stringify(resolved));
    catalogue.assets.forEach((asset, position) => {
      const text = state.textOf(asset);
      const rank = state.rankDocuments.get(asset);
      const kinds = state.collectionKinds.get(asset);
      const allowedKinds = state.collectionAllowedKinds.get(asset);
      const saved: RowState = {
        status: state.searchableStatus.get(asset),
        kinds: kinds && [...kinds],
        allowedKinds: allowedKinds && [...allowedKinds],
        set: state.generatedSets.get(asset),
        toolStyles:
          asset.kind === 'tool' && asset.cardType !== 'collection' ? (state.toolStyles.get(asset) ?? null) : undefined,
        rank: rank && {
          ...rank,
          names: [...rank.names],
          fields: rank.fields.map(([weight, tokens]) => [weight, tokens.join(' ')]),
        },
      };
      const lean = leanOf(asset);
      // The full asset is the lean row plus the fields it dropped, in the asset's own key order.
      const rest = Object.fromEntries(
        Object.entries(asset).filter(([key]) => !(key in lean) || LEAN_REDUCED.includes(key)),
      );
      // Unranked (uncarded) rows rank as collection 0, status 2 when there are no words (catalogRank).
      row.run(
        position,
        rank?.collection ?? 0,
        rank?.status ?? 2,
        asset.cardType === 'collection' ? '*' : (asset.kind ?? ''),
        JSON.stringify({ asset: lean, state: saved } satisfies Row),
      );
      const fullRow: FullRow = [Object.keys(asset), rest];
      const preview = recoveredToolPreview(catalogue, asset);
      if (preview) fullRow.push(preview);
      full.run(position, JSON.stringify(fullRow));
      word.run(position, text);
    });
    db.exec(`CREATE INDEX rows_unranked ON rows (collection, status DESC, position);
      CREATE INDEX rows_kind ON rows (kind, collection, status DESC, position);`);
    const atlas = index.collections[ATLAS_COLLECTION_ID];
    const meta = {
      version: SNAPSHOT_VERSION,
      toolProjection: TOOL_PROJECTION_VERSION,
      built: String(built),
      generation: catalogue.generation,
      catalogPackCount: String(catalogue.catalogPackCount),
      packs: JSON.stringify(catalogue.packs),
      atlas: JSON.stringify(atlas ?? null),
      cardIndex: JSON.stringify({ version: index.version, built: index.built, vocab: index.vocab }),
      inputs: JSON.stringify(index.inputs ?? []),
      deps: JSON.stringify(deps),
    };
    const put = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
    for (const [key, value] of Object.entries(meta)) put.run(key, value);
    db.exec('COMMIT');
    db.close();
    renameSync(temporary, target);
  } catch (error) {
    if (db.isOpen) db.close();
    try {
      unlinkSync(temporary);
    } catch {
      /* already gone */
    }
    throw error;
  }
  return target;
}

/**
 * The open snapshot, `fresh` when every recorded input is unchanged and the card index still holds. With the index's
 * sidecar that is its directory stamps (`verify`: the caller must still check the cards it returns, as stamps miss
 * in-place edits); without one, every card file is listed and checked. Undefined when missing, damaged or older.
 */
async function openSnapshot(
  root: string,
): Promise<{ db: DatabaseSync; meta: Record<string, string>; fresh: boolean; verify: boolean } | undefined> {
  const path = join(root, CATALOG_SNAPSHOT_PATH);
  if (!existsSync(path)) return undefined;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    const meta = Object.fromEntries(
      (db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [
        r.key,
        r.value,
      ]),
    );
    if (meta.version === SNAPSHOT_VERSION) {
      const built = Number(meta.built);
      // Older projections may have omitted recoverable tools entirely. Refresh them without blocking search.
      const toolsCurrent = meta.toolProjection === TOOL_PROJECTION_VERSION;
      const inputsUnchanged = (JSON.parse(meta.deps!) as Dep[]).every((dep) => {
        const now = stamp(root, dep[0]);
        return now[1] === dep[1] && now[2] === dep[2];
      });
      // Listing and stat'ing every card file took about a minute on the 244k-card library (#1896).
      const stamped = inputsUnchanged ? await indexStampsCurrent(root) : false;
      if (stamped) return { db, meta, fresh: toolsCurrent, verify: true };
      const fresh =
        toolsCurrent && stamped === undefined && unchangedCards(root, JSON.parse(meta.inputs!) as string[], built);
      return { db, meta, fresh, verify: false };
    }
  } catch {
    /* A damaged or foreign file is rebuilt like a stale one. */
  }
  db?.close();
  return undefined;
}

/** The card index's freshness test: an identical card file list (adds, removes, renames), none modified since `built`. */
function unchangedCards(root: string, inputs: string[], built: number): boolean {
  const files = cardFilesSync(root);
  if (files.length !== inputs.length || files.some((file, at) => file !== inputs[at])) return false;
  return files.every((file) => statSync(join(root, file)).mtimeMs <= built);
}

/** FTS already proved the row holds every query token, so those tokens stand in for its search text. */
function restore(row: Row, text: string): CatalogAsset {
  const { asset, state: saved } = row;
  state.searchableText.set(asset, text);
  if (saved.status !== undefined) state.searchableStatus.set(asset, saved.status);
  if (saved.kinds) state.collectionKinds.set(asset, new Set(saved.kinds));
  if (saved.allowedKinds) state.collectionAllowedKinds.set(asset, new Set(saved.allowedKinds));
  if (saved.set) state.generatedSets.set(asset, saved.set);
  if (saved.toolStyles !== undefined) state.toolStyles.set(asset, saved.toolStyles);
  if (saved.rank)
    state.rankDocuments.set(asset, {
      ...saved.rank,
      names: new Set(saved.rank.names),
      fields: saved.rank.fields.map(([weight, tokens]) => [weight, tokens ? tokens.split(' ') : []]),
    });
  return asset;
}

/** Search the snapshot: FTS narrows the rows, then the shared catalogue search ranks them exactly as in memory. */
function searchSnapshot(
  root: string,
  db: DatabaseSync,
  meta: Record<string, string>,
  query: CatalogQuery,
  limit: number,
  matches?: Record<string, number>,
): CatalogHit[] {
  const tokens = [...new Set(searchTokens(query.words ?? ''))];
  if (query.words?.trim() && !tokens.length) return [];
  const tokenText = ` ${tokens.join(' ')} `;
  const positions = new Map<CatalogAsset, number>();
  const fullCard = db.prepare('SELECT data FROM cards WHERE id = ?');
  const parse = (row: unknown) => {
    const { position, lean } = row as { position: number; lean: string };
    const asset = restore(JSON.parse(lean) as Row, tokenText);
    // Older snapshots do not carry tool styles in their lean rows. Read only matching tool cards so they remain
    // usable without rebuilding a large library snapshot after an upgrade.
    if (
      (query.gameFamily || query.style || query.styles?.length) &&
      asset.kind === 'tool' &&
      asset.cardType !== 'collection' &&
      !state.toolStyles.has(asset)
    ) {
      const saved = fullCard.get(asset.id) as { data: string } | undefined;
      const card = saved ? (JSON.parse(saved.data) as ResolvedCard) : undefined;
      // Old snapshots can contain recovered tools without a card row. Do not guess their compatibility.
      state.toolStyles.set(asset, card ? (card.tool?.styles ?? []) : null);
    }
    positions.set(asset, position);
    return asset;
  };
  const atlas = JSON.parse(meta.atlas!) as ResolvedCard | null;
  const shell: CardIndex = {
    ...(JSON.parse(meta.cardIndex!) as Pick<CardIndex, 'version' | 'built' | 'vocab'>),
    cards: [],
    collections: atlas ? { [ATLAS_COLLECTION_ID]: atlas } : {},
    soundSets: [],
    errors: [],
  };
  // Use tags come from the curated file, not the snapshot, so a snapshot from before a tag edit still filters right.
  const packs = (JSON.parse(meta.packs!) as CatalogIndex['packs']).map((pack) => ({
    ...pack,
    tags: tagsOfPack(pack.id),
  }));
  const catalogue = (assets: CatalogAsset[]): CatalogIndex => ({
    assets,
    packs,
    catalogPackCount: Number(meta.catalogPackCount),
    recovered: new Map(),
    toolRecoveryInputs: [],
    collectionStyles: new Map(),
    uncardedRoots: [],
    atlas: { root, cards: shell },
    generation: meta.generation!,
  });
  // A superset of searchCatalog's kind test: collections ('*') match through their member kinds.
  const kinds = !query.kind ? [] : query.kind === 'sprite' ? ['sprite', 'tile', 'sheet', '*'] : [query.kind, '*'];
  const kindFilter = kinds.length ? `kind IN (${kinds.map(() => '?').join(', ')})` : '1';
  let assets: CatalogAsset[];
  if (tokens.length) {
    assets = db
      .prepare(
        `SELECT position, lean FROM rows WHERE ${kindFilter}
          AND position IN (SELECT rowid FROM words WHERE words MATCH ?) ORDER BY position`,
      )
      .all(...kinds, tokens.map((token) => `"${token}"`).join(' AND '))
      .map(parse);
  } else {
    // Without words every row ranks by (collection, status, id), so walk that order and stop after a full page.
    // The order comes from the covering index alone; rows are read by key only as the walk reaches them.
    const order = db
      .prepare(`SELECT position FROM rows WHERE ${kindFilter} ORDER BY collection, status DESC, position`)
      .all(...kinds) as { position: number }[];
    const lean = db.prepare('SELECT position, lean FROM rows WHERE position = ?');
    assets = [];
    for (let at = 0; at < order.length && assets.length < limit; at += 2000) {
      const chunk = order.slice(at, at + 2000).map(({ position }) => parse(lean.get(position)));
      assets.push(...searchCatalog(catalogue(chunk), query, false));
    }
  }
  const fullAsset = db.prepare('SELECT rest FROM assets WHERE position = ?');
  const page = searchCatalogPage(catalogue(assets), query, limit, undefined, false);
  if (matches) Object.assign(matches, page.matches);
  return page.assets.map((hit) => {
    const position = positions.get(hit);
    let asset = hit;
    let preview: string | undefined;
    if (position !== undefined) {
      const [keys, rest, recoveredPreview] = JSON.parse((fullAsset.get(position) as { rest: string }).rest) as FullRow;
      const lean = hit as Record<string, unknown>;
      asset = Object.fromEntries(keys.map((key) => [key, key in rest ? rest[key] : lean[key]])) as CatalogAsset;
      if (isPreviewKey(recoveredPreview)) preview = recoveredPreview;
    }
    const card = fullCard.get(asset.id) as { data: string } | undefined;
    const resolved = card ? (JSON.parse(card.data) as ResolvedCard) : cardById(root, shell, asset.id);
    const styles = state.toolStyles.get(hit) ?? resolved?.tool?.styles;
    if (asset.kind === 'tool' && styles?.length && !asset.toolStyles) asset = { ...asset, toolStyles: [...styles] };
    return { asset, card: resolved, ...(preview ? { recoveredToolPreview: preview } : {}) };
  });
}

/** The card index and catalogue as they are now, and when reading them started. */
async function loadInputs(root: string): Promise<{ index: CardIndex; catalogue: CatalogIndex; started: number }> {
  const started = Date.now();
  // Loaded only to rebuild: a fresh snapshot's search must not pay for the card loaders' imports (#1896).
  const [{ loadIndex }, { loadCatalog }] = await Promise.all([import('./build.js'), import('./catalog-load.js')]);
  const index = await loadIndex(root);
  return { index, catalogue: await loadCatalog(root, index), started };
}

/**
 * The detached rebuild's work (`catalog-refresh.js`): skip it when a rebuild that started after `requested` (when the
 * search found the snapshot stale) already saved a fresh one, otherwise rebuild. A failure is kept in REFRESH_LOG so
 * stale searches can report it; success removes the log.
 */
export async function refreshCatalogSnapshot(root: string, requested: number): Promise<void> {
  const log = join(root, REFRESH_LOG);
  try {
    const open = await openSnapshot(root);
    open?.db.close();
    // Directory stamps miss in-place card edits, so `fresh` alone cannot prove the requested change is in it.
    if (open?.fresh && Number(open.meta.built) >= requested) return;
    const { index, catalogue, started } = await loadInputs(root);
    writeCatalogSnapshot(root, catalogue, index, started);
    rmSync(log, { force: true });
  } catch (error) {
    writeFileSync(log, `${error instanceof Error ? error.message : String(error)}\n`);
    throw error;
  }
}

/**
 * Run the rebuild in a detached process, so it finishes and saves the snapshot even when the search that started it
 * is killed by its caller's timeout (#2448). The lock keeps it to one rebuild at a time: `wait` queues behind a
 * running one and resolves when this one exits; otherwise it is skipped while another runs and resolves at once.
 * Resolves false when no rebuild could start (a read-only library).
 */
function refreshDetached(root: string, wait: boolean): Promise<boolean> {
  try {
    accessSync(join(root, 'index'), constants.W_OK);
  } catch {
    return Promise.resolve(false);
  }
  const node = [
    process.execPath,
    fileURLToPath(new URL('../dist/catalog-refresh.js', import.meta.url)),
    root,
    // A missing snapshot is satisfied by any fresh one, so a queued rebuild reuses the one it waited behind.
    String(wait ? 0 : Date.now()),
  ];
  return new Promise((resolve) => {
    const start = (command: string, args: string[], fallback?: () => void) => {
      const child = spawn(command, args, { detached: true, stdio: 'ignore' });
      child.on('error', () => (fallback ? fallback() : resolve(false)));
      if (wait) child.on('exit', () => resolve(true));
      // A waiting search keeps the child referenced, or Node would exit with the search unsettled.
      else child.on('spawn', () => resolve(true)).unref();
    };
    const lock = join(root, 'index', REBUILD_LOCK);
    // Without flock (not on every host) the rebuild still runs, just unserialised.
    start('flock', [...(wait ? ['-w', '3600'] : ['-n']), lock, ...node], () => start(node[0]!, node.slice(1)));
  });
}

/** The first line of the last background rebuild's error, when it failed after the snapshot was built. */
function refreshFailure(root: string, built: number): string | undefined {
  try {
    const log = join(root, REFRESH_LOG);
    if (statSync(log).mtimeMs <= built) return undefined;
    return readFileSync(log, 'utf8').split('\n')[0];
  } catch {
    return undefined;
  }
}

/** Search an open snapshot; undefined when it is damaged. A stale one answers with a warning and starts a rebuild. */
async function searchOpen(
  root: string,
  open: NonNullable<Awaited<ReturnType<typeof openSnapshot>>>,
  query: CatalogQuery,
  limit: number,
  matches?: Record<string, number>,
): Promise<CatalogHit[] | undefined> {
  try {
    if (matches) for (const key of Object.keys(matches)) delete matches[key];
    const hits = searchSnapshot(root, open.db, open.meta, query, limit, matches);
    const cards = hits.flatMap((hit) => (hit.card ? [hit.card] : []));
    if (!open.fresh || (open.verify && !(await cardsUnchanged(root, cards)))) {
      const built = Number(open.meta.built);
      const failure = refreshFailure(root, built);
      const refreshing = await refreshDetached(root, false);
      process.emitWarning(
        `catalogue search snapshot built ${new Date(built).toISOString()} is stale; these results may miss recent ` +
          `library changes${refreshing ? ' while it is rebuilt in the background' : ' (the library is read-only)'}` +
          (failure ? `; the last background rebuild failed: ${failure}` : ''),
        { code: 'OGM_CATALOG_SNAPSHOT_STALE' },
      );
    }
    return hits;
  } catch {
    return undefined; /* A damaged snapshot is rebuilt like a missing one. */
  } finally {
    open.db.close();
  }
}

/**
 * Ordinary catalogue search for one-shot callers (the CLI). Reads the persisted snapshot. A stale one still answers,
 * with a warning, while one detached rebuild refreshes it. A missing, damaged or older one waits for a detached
 * rebuild (shared with concurrent searches) and reads its result; a read-only library is searched in memory.
 */
export async function searchCatalogue(
  root: string,
  query: CatalogQuery,
  limit: number,
  matches?: Record<string, number>,
): Promise<CatalogHit[]> {
  for (const rebuild of [false, true]) {
    if (rebuild && !(await refreshDetached(root, true))) break;
    const open = await openSnapshot(root);
    const hits = open && (await searchOpen(root, open, query, limit, matches));
    if (hits) return hits;
  }
  const { index, catalogue, started } = await loadInputs(root);
  try {
    writeCatalogSnapshot(root, catalogue, index, started);
  } catch (error) {
    process.emitWarning(
      `catalogue search snapshot not written; searching in memory (${error instanceof Error ? error.message : String(error)})`,
      { code: 'OGM_CATALOG_SNAPSHOT_NOT_WRITTEN' },
    );
  }
  const byId = new Map(index.cards.map((card) => [card.id, card]));
  const page = searchCatalogPage(catalogue, query, limit, undefined, false);
  if (matches) {
    // A discarded snapshot result may have filled it already.
    for (const key of Object.keys(matches)) delete matches[key];
    Object.assign(matches, page.matches);
  }
  return page.assets.map((asset) => {
    const preview = recoveredToolPreview(catalogue, asset);
    return {
      asset,
      card: byId.get(asset.id) ?? cardById(root, index, asset.id),
      ...(preview ? { recoveredToolPreview: preview } : {}),
    };
  });
}

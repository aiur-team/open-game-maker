import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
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
import { decodeCatalogCursor } from './catalog-cursor.js';
import { CATALOG_SEARCH_BUSY_EXIT, CatalogSearchBusyError, withFullCatalogSearchLock } from './catalog-search-lock.js';
import { INDEX_PATH } from './index-constants.js';
import { ensureIndexDirectory, lockIndex } from './index-lock.js';
import { legacyInputsUnchanged } from './catalog-inputs.js';
import {
  cardsUnchanged,
  identityOf,
  indexedCardSources,
  indexStampsCurrent,
  publishedIdentity,
  sameIdentity,
} from './id-index.js';
import {
  catalogBrowseStats,
  catalogSearchState as state,
  searchCatalog,
  searchCatalogPage,
  searchCatalogPageAsync,
  searchTokens,
} from './catalog.js';
import type { CatalogAsset, CatalogBrowseStats, CatalogIndex, CatalogQuery } from './catalog.js';
import { catalogScopeDetails } from './catalog-scope.js';
import { catalogAudioSourceHash, catalogTaxonomyEvidence, rememberRecoveredTaxonomy } from './catalog-taxonomy.js';
import type { RecoveredMedia } from './catalog-recover.js';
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
const SNAPSHOT_VERSION = '9'; // 9: browser views, samples and taxonomy evidence for API readers.
const TOOL_PROJECTION_VERSION = '4';
const TOOL_CARD_DIRECTORY = `${join('packs', TOOLS_PACK, 'cards')}${sep}`;

type Dep = [path: string, mtimeMs: number, size: number];
type RowState = {
  status?: boolean;
  kinds?: CatalogKind[];
  allowedKinds?: CatalogKind[];
  set?: string;
  taxonomy?: ReturnType<typeof catalogTaxonomyEvidence>;
  audioHash?: string;
  toolStyles?: readonly string[] | null;
  // Field tokens never hold spaces; one joined string per field parses far faster than a token array.
  rank?: Omit<PreparedSearchRank, 'names' | 'fields'> & { names: string[]; fields: [number, string][] };
};
type Row = { asset: CatalogAsset; state: RowState };
type FullRow = [keys: string[], rest: Record<string, unknown>, recoveredToolPreview?: string];
export type CatalogHit = { asset: CatalogAsset; card?: ResolvedCard; recoveredToolPreview?: string };
type Page = ReturnType<typeof searchCatalogPage>;
type Scope = ReturnType<typeof catalogScopeDetails>;
type SavedScope = { [K in keyof Scope]: Scope[K] extends Map<infer A, infer B> ? [A, B][] : never };
type SavedBrowse = { all: CatalogBrowseStats; game: CatalogBrowseStats };
export type CatalogSource = CatalogIndex & Partial<Pick<PublishedCatalog, 'snapshot'>>;
export type PublishedCatalog = CatalogIndex & {
  snapshot: {
    asset(id: string): CatalogAsset | undefined;
    rows(pack?: string, offset?: number): Iterable<{ asset: CatalogAsset; full(): CatalogAsset }>;
    isCurrent(): boolean;
    media(id: string): RecoveredMedia | undefined;
    scope: Scope;
    search(query: CatalogQuery, limit: number, cursor?: string, includeFacets?: boolean): Promise<Page>;
  };
};

function recoveredToolPreview(catalogue: CatalogIndex, asset: CatalogAsset): string | undefined {
  if (asset.kind !== 'tool' || !asset.rights.uses.length) return;
  const previews = catalogue.recovered.get(asset.id)?.previews;
  return previews?.sheet ?? previews?.thumb;
}

const LEAN_REDUCED = ['tags', 'previews', 'usedIn', 'clips', 'pack'];
/** Only what filtering and ranking read; media, clips and the card load for the final page alone. */
function leanOf(asset: CatalogAsset): CatalogAsset {
  const {
    id,
    title,
    kind,
    cardType,
    kinds,
    pack,
    license,
    rights,
    aiGenerated,
    style,
    povFit,
    genres,
    type,
    unindexed,
    rigId,
    targetRigId,
  } = asset;
  return {
    id,
    title,
    kind,
    ...(cardType ? { cardType } : {}),
    ...(kinds ? { kinds } : {}),
    ...(unindexed ? { unindexed } : {}),
    ...(rigId ? { rigId } : {}),
    ...(targetRigId ? { targetRigId } : {}),
    pack: { id: pack.id } as CatalogAsset['pack'],
    license,
    rights,
    aiGenerated,
    style,
    ...(povFit ? { povFit } : {}),
    ...(genres ? { genres } : {}),
    ...(type ? { type } : {}),
    tags: [],
    previews: {
      thumb: asset.previews.thumb,
      specimen: asset.previews.specimen,
      diorama: asset.previews.diorama,
      sheet: asset.previews.sheet,
      ...(unindexed ? {} : { source: asset.previews.source, loop: asset.previews.loop, clip: asset.previews.clip }),
    },
    usedIn: [],
    clips: asset.clips.slice(0, 1),
  };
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

/** Check the reader's format and its exact card generation without loading asset rows. */
export function isCatalogSnapshotPublished(root: string): boolean {
  const publication = openCatalogPublication(root);
  if (!publication) return false;
  try {
    const json = statSync(join(root, INDEX_PATH), { throwIfNoEntry: false });
    return json !== undefined && publication.cardIdentity === JSON.stringify(identityOf(json));
  } finally {
    publication.db.close();
  }
}

/**
 * Write the snapshot atomically beside the card index. `built` is when the caller started reading the inputs: an
 * input changed after it was read during the build, so the write is refused rather than stamped fresh (#1771 review).
 * Throws when the library is read-only or an input changed.
 */
export async function writeCatalogSnapshot(
  root: string,
  catalogue: CatalogIndex,
  index: CardIndex,
  built: number,
): Promise<string> {
  // The card index is derived and rewritten by this same build; card files themselves are checked against `built`.
  // `built` is whole milliseconds (Date.now()) while mtimes carry fractions, so an input written in the same millisecond
  // the build started in, just before it, would read as newer; compare at the clock's resolution instead (#2378).
  const deps = [...dependencies(root, catalogue, index)].map((path) => stamp(root, path));
  const identity = publishedIdentity.get(index);
  const cardIdentity = JSON.stringify(identity ?? null);
  const changed = deps.find(([path, mtimeMs]) => path !== INDEX_PATH && Math.floor(mtimeMs) > built);
  if (changed) throw new Error(`${changed[0]} changed while the catalogue snapshot was being built`);
  const directory = ensureIndexDirectory(root);
  const target = join(root, CATALOG_SNAPSHOT_PATH);
  const temporary = join(directory, `.catalog-search.${process.pid}.${randomUUID()}.tmp`);
  const db = new DatabaseSync(temporary);
  try {
    db.exec(`PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE rows (
        position INTEGER PRIMARY KEY, collection INTEGER NOT NULL, status INTEGER NOT NULL, kind TEXT NOT NULL,
        lean TEXT NOT NULL, id TEXT NOT NULL, pack TEXT NOT NULL, browse INTEGER NOT NULL);
      CREATE TABLE assets (position INTEGER PRIMARY KEY, rest TEXT NOT NULL);
      CREATE TABLE cards (id TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE media (id TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID;
      CREATE VIRTUAL TABLE words USING fts5(text, content='', detail=none);`);
    db.exec('BEGIN');
    const row = db.prepare('INSERT INTO rows VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const full = db.prepare('INSERT INTO assets (position, rest) VALUES (?, ?)');
    const word = db.prepare('INSERT INTO words (rowid, text) VALUES (?, ?)');
    const card = db.prepare('INSERT OR IGNORE INTO cards (id, data) VALUES (?, ?)');
    const media = db.prepare('INSERT INTO media (id, data) VALUES (?, ?)');
    for (const [id, { rights, previews, clipThumbs, sourcePath, sourceFiles }] of catalogue.recovered) {
      media.run(id, JSON.stringify({ rights, previews, clipThumbs, sourcePath, sourceFiles }));
    }
    const assetIds = new Set(catalogue.assets.map((asset) => asset.id));
    for (const resolved of index.cards) if (assetIds.has(resolved.id)) card.run(resolved.id, JSON.stringify(resolved));
    const all = catalogBrowseStats();
    const game = catalogBrowseStats();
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
        taxonomy: catalogTaxonomyEvidence(asset),
        audioHash: catalogAudioSourceHash(asset),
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
      const browsable = saved.status !== false;
      const inGame = browsable && asset.rights.uses.includes('in-game');
      if (browsable) all.add(asset);
      if (inGame) game.add(asset);
      // Unranked (uncarded) rows rank as collection 0, status 2 when there are no words (catalogRank).
      row.run(
        position,
        rank?.collection ?? 0,
        rank?.status ?? 2,
        asset.cardType === 'collection' ? '*' : (asset.kind ?? ''),
        JSON.stringify({ asset: lean, state: saved } satisfies Row),
        asset.id,
        asset.pack.id,
        inGame ? 3 : browsable ? 1 : 0,
      );
      const fullRow: FullRow = [Object.keys(asset), rest];
      const preview = recoveredToolPreview(catalogue, asset);
      if (preview) fullRow.push(preview);
      full.run(position, JSON.stringify(fullRow));
      word.run(position, text);
    });
    db.exec(`CREATE INDEX rows_unranked ON rows (collection, status DESC, position);
      CREATE INDEX rows_kind ON rows (kind, collection, status DESC, position);
      CREATE INDEX rows_id ON rows (id, position);
      CREATE INDEX rows_pack ON rows (pack);
      CREATE INDEX rows_browse_all ON rows (collection, status DESC, position) WHERE browse > 0;
      CREATE INDEX rows_browse_game ON rows (collection, status DESC, position) WHERE browse = 3;`);
    const atlas = index.collections[ATLAS_COLLECTION_ID];
    const scope = catalogScopeDetails(catalogue.assets, catalogue.packs);
    const meta = {
      version: SNAPSHOT_VERSION,
      toolProjection: TOOL_PROJECTION_VERSION,
      built: String(built),
      generation: catalogue.generation,
      catalogPackCount: String(catalogue.catalogPackCount),
      packs: JSON.stringify(catalogue.packs),
      atlas: JSON.stringify(atlas ?? null),
      cardIndex: JSON.stringify({ version: index.version, built: index.built, vocab: index.vocab }),
      cardIdentity,
      inputs: JSON.stringify(index.inputs ?? []),
      deps: JSON.stringify(deps),
      scope: JSON.stringify({
        previews: [...scope.previews],
        subpackAssets: [...scope.subpackAssets],
        audioArt: [...scope.audioArt],
      } satisfies SavedScope),
      browse: JSON.stringify({ all: all.stats, game: game.stats } satisfies SavedBrowse),
    };
    const put = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
    for (const [key, value] of Object.entries(meta)) put.run(key, value);
    db.exec('COMMIT');
    db.close();
    const release = await lockIndex(root);
    if (!release) throw new Error('Could not lock catalogue snapshot publication');
    try {
      if (identity && !sameIdentity(statSync(join(root, INDEX_PATH)), identity))
        throw new Error(`${INDEX_PATH} changed while the catalogue snapshot was being built`);
      const current = openCatalogPublication(root);
      current?.db.close();
      if (current && (!identity || current.cardIdentity === cardIdentity) && current.built > built) {
        unlinkSync(temporary);
        return target;
      }
      const superseded = deps.find(([path, mtime, size]) => {
        const [, currentTime, currentSize] = stamp(root, path);
        return mtime !== currentTime || size !== currentSize;
      });
      if (superseded) throw new Error(`${superseded[0]} changed while the catalogue snapshot was being built`);
      renameSync(temporary, target);
    } finally {
      await release();
    }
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
 * Directory stamps and a check of the returned cards cover changes without reading the whole file list.
 * A snapshot without current stamps can still answer with a stale warning.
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
      (db.prepare("SELECT key, value FROM meta WHERE key <> 'inputs'").all() as { key: string; value: string }[]).map(
        ({ key, value }) => [key, value],
      ),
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
      const fresh = toolsCurrent && (stamped ?? legacyInputsUnchanged(root, db, built));
      return { db, meta, fresh, verify: stamped === true };
    }
  } catch {
    /* A damaged or foreign file is rebuilt like a stale one. */
  }
  db?.close();
  return undefined;
}

/** FTS already proved the row holds every query token, so those tokens stand in for its search text. */
function restore(row: Row, text: string): CatalogAsset {
  const { asset, state: saved } = row;
  state.searchableText.set(asset, text);
  if (saved.status !== undefined) state.searchableStatus.set(asset, saved.status);
  if (saved.kinds) state.collectionKinds.set(asset, new Set(saved.kinds));
  if (saved.allowedKinds) state.collectionAllowedKinds.set(asset, new Set(saved.allowedKinds));
  if (saved.set) state.generatedSets.set(asset, saved.set);
  if (saved.taxonomy || saved.audioHash) rememberRecoveredTaxonomy(asset, saved.taxonomy ?? {}, saved.audioHash);
  if (saved.toolStyles !== undefined) state.toolStyles.set(asset, saved.toolStyles);
  if (saved.rank)
    state.rankDocuments.set(asset, {
      ...saved.rank,
      names: new Set(saved.rank.names),
      fields: saved.rank.fields.map(([weight, tokens]) => [weight, tokens ? tokens.split(' ') : []]),
    });
  return asset;
}

function catalogueFtsMatch(tokens: string[], query: CatalogQuery): string {
  const quoted = (words: string[]) => words.map((word) => `"${word}"`).join(' AND ');
  const words = quoted(tokens);
  const selections = [...(query.allowedIds ?? []), ...(query.allowedPacks ?? [])];
  // The indexed text includes the card and pack IDs. Use small allowlists to narrow FTS candidates,
  // then apply the exact ID and pack checks in the shared filter.
  if (selections.length === 0 || selections.length > 32) return words;
  const alternatives = selections.map((id) => quoted([...new Set(searchTokens(id))]));
  if (alternatives.some((clause) => !clause)) return words;
  return `${words} AND (${alternatives.map((clause) => `(${clause})`).join(' OR ')})`;
}

function catalogShell(root: string, meta: Record<string, string>): CatalogIndex {
  const atlas = JSON.parse(meta.atlas!) as ResolvedCard | null;
  return {
    assets: [],
    packs: (JSON.parse(meta.packs!) as CatalogIndex['packs']).map((pack) => ({ ...pack, tags: tagsOfPack(pack.id) })),
    catalogPackCount: Number(meta.catalogPackCount),
    recovered: new Map(),
    toolRecoveryInputs: [],
    collectionStyles: new Map(),
    uncardedRoots: [],
    atlas: {
      root,
      cards: {
        ...(JSON.parse(meta.cardIndex!) as Pick<CardIndex, 'version' | 'built' | 'vocab'>),
        cards: [],
        collections: atlas ? { [ATLAS_COLLECTION_ID]: atlas } : {},
        soundSets: [],
        errors: [],
      },
    },
    generation: meta.generation!,
  };
}

function hydrate(asset: CatalogAsset, data: string): CatalogAsset {
  const [keys, rest] = JSON.parse(data) as [string[], Record<string, unknown>];
  const lean = asset as Record<string, unknown>;
  return Object.fromEntries(keys.map((key) => [key, key in rest ? rest[key] : lean[key]])) as CatalogAsset;
}

function openCatalogPublication(root: string) {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH), { readOnly: true });
    const meta = Object.fromEntries(
      (
        db.prepare("SELECT key, value FROM meta WHERE key NOT IN ('inputs', 'deps')").all() as {
          key: string;
          value: string;
        }[]
      ).map(({ key, value }) => [key, value]),
    );
    const built = Number(meta.built);
    if (meta.version !== SNAPSHOT_VERSION || !Number.isFinite(built)) throw new Error('Unsupported catalogue snapshot');
    db.prepare('SELECT position, collection, status, kind, lean, id, pack, browse FROM rows LIMIT 0');
    db.prepare('SELECT rowid FROM words WHERE words MATCH ? LIMIT 0');
    const byId = db.prepare(`SELECT rows.lean, assets.rest FROM rows JOIN assets USING (position)
      WHERE rows.id = ? ORDER BY rows.position LIMIT 1`);
    const extra = db.prepare('SELECT rest FROM assets WHERE position = ?');
    const media = db.prepare('SELECT data FROM media WHERE id = ?');
    const { previews, subpackAssets, audioArt } = JSON.parse(meta.scope!) as SavedScope;
    const browse = JSON.parse(meta.browse!) as SavedBrowse;
    const source = catalogShell(root, meta);
    const connection = db;
    const usedIn = (asset: CatalogAsset) => {
      asset.usedIn = source.usedIn?.get(asset.id) ?? [];
      return asset;
    };
    const catalogue = Object.assign(source, {
      snapshot: {
        asset(id: string) {
          const row = byId.get(id) as { lean: string; rest: string } | undefined;
          if (!row) return undefined;
          const parsed = JSON.parse(row.lean) as Row;
          return usedIn(restore({ ...parsed, asset: hydrate(parsed.asset, row.rest) }, ''));
        },
        *rows(pack?: string, offset = 0) {
          // Separate statements let concurrent taxonomy requests yield between batches.
          const rows =
            pack === undefined
              ? connection
                  .prepare('SELECT position, lean FROM rows ORDER BY position LIMIT -1 OFFSET ?')
                  .iterate(offset)
              : connection
                  .prepare('SELECT position, lean FROM rows WHERE pack = ? ORDER BY position LIMIT -1 OFFSET ?')
                  .iterate(pack, offset);
          for (const { position, lean } of rows as Iterable<{ position: number; lean: string }>) {
            const parsed = JSON.parse(lean) as Row;
            yield {
              asset: restore(parsed, ''),
              full: () => usedIn(hydrate(parsed.asset, (extra.get(position) as { rest: string }).rest)),
            };
          }
        },
        isCurrent() {
          const json = statSync(join(root, INDEX_PATH), { throwIfNoEntry: false });
          return json !== undefined && meta.cardIdentity === JSON.stringify(identityOf(json));
        },
        media(id: string) {
          const row = media.get(id) as { data: string } | undefined;
          return row && (JSON.parse(row.data) as RecoveredMedia);
        },
        scope: { previews: new Map(previews), subpackAssets: new Map(subpackAssets), audioArt: new Map(audioArt) },
        async search(query: CatalogQuery, limit: number, cursor?: string, includeFacets = true) {
          const page = await searchPublishedCatalog(connection, source, browse, query, limit, cursor, includeFacets);
          return { ...page, assets: page.assets.map(usedIn) };
        },
      },
    });
    return { db, catalogue, built, cardIdentity: meta.cardIdentity };
  } catch {
    db?.close();
    return undefined;
  }
}

/** Open the last snapshot installed by the writer. All lookups stay on the same open SQLite file across replacement. */
export function openPublishedCatalog(root: string): PublishedCatalog | undefined {
  return openCatalogPublication(root)?.catalogue;
}

async function searchPublishedCatalog(
  db: DatabaseSync,
  source: CatalogIndex,
  browse: SavedBrowse,
  query: CatalogQuery,
  limit: number,
  cursor: string | undefined,
  includeFacets: boolean,
): Promise<Page> {
  const tokens = [...new Set(searchTokens(query.words ?? ''))];
  if (query.words?.trim() && !tokens.length) return searchCatalogPage(source, query, limit, cursor, includeFacets);
  const defaultBrowse =
    (query.use === undefined || query.use === 'in-game') &&
    Object.entries(query).every(([field, value]) => field === 'use' || value === undefined);
  const stats = defaultBrowse ? (query.use === 'in-game' ? browse.game : browse.all) : undefined;
  const parameters: string[] = [];
  const conditions: string[] = [];
  const whereIn = (column: string, values: string[]) => {
    if (!values.length) return;
    conditions.push(`${column} IN (${values.map(() => '?').join(', ')})`);
    parameters.push(...values);
  };
  if (tokens.length) {
    conditions.push('words MATCH ?');
    parameters.push(catalogueFtsMatch(tokens, query));
  }
  const packs = query.packs?.length ? query.packs : query.pack ? [query.pack] : [];
  whereIn('rows.pack', packs);
  const kinds: string[] = query.kinds?.length ? query.kinds : query.kind ? [query.kind] : [];
  if (kinds.length)
    whereIn('rows.kind', [...new Set([...kinds, '*', ...(kinds.includes('sprite') ? ['tile', 'sheet'] : [])])]);
  else if (query.editorKind)
    whereIn('rows.kind', [query.editorKind, ...(query.editorKind === 'animation' && query.editorRig ? ['model'] : [])]);
  if (stats) conditions.push(query.use === 'in-game' ? 'rows.browse = 3' : 'rows.browse > 0');
  // A multi-kind filter can require a SQLite sort. Keep JSON payloads out of that sort.
  const sortedPositions = !tokens.length && !stats;
  const statement = db.prepare(
    `SELECT rows.position${sortedPositions ? '' : ', rows.lean'} FROM ${
      tokens.length ? 'words CROSS JOIN rows ON rows.position = words.rowid' : 'rows'
    }${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''}${
      tokens.length ? '' : ' ORDER BY rows.collection, rows.status DESC, rows.position'
    }${stats ? ' LIMIT ? OFFSET ?' : ''}`,
  );
  const readLean = sortedPositions ? db.prepare('SELECT lean FROM rows WHERE position = ?') : undefined;
  const tokenText = ` ${tokens.join(' ')} `;
  const positions = new WeakMap<CatalogAsset, number>();
  const packTitles = query.browse && new Map(source.packs.map(({ id, title }) => [id, title]));
  const offset = cursor ? (decodeCatalogCursor(cursor)?.ordinary ?? 0) : 0;
  function* candidates() {
    if (stats && offset >= stats.total) return;
    const bindings = stats ? [...parameters, limit, offset] : parameters;
    for (const row of statement.iterate(...bindings) as Iterable<{ position: number; lean: string }>) {
      const { position } = row;
      const { lean } = readLean ? (readLean.get(position) as { lean: string }) : row;
      const asset = restore(JSON.parse(lean) as Row, tokenText);
      if (packTitles) asset.pack.title = packTitles.get(asset.pack.id) ?? asset.pack.id;
      positions.set(asset, position);
      yield asset;
    }
  }
  const compact = (asset: CatalogAsset): CatalogAsset => {
    // Ranking and tie spreading need only the identities after filtering and facet counting.
    const key = { id: asset.id, title: asset.title, pack: { id: asset.pack.id } } as CatalogAsset;
    positions.set(key, positions.get(asset)!);
    return key;
  };
  const page = await searchCatalogPageAsync(
    source,
    query,
    limit,
    cursor,
    includeFacets,
    candidates(),
    tokens.length === 0,
    stats,
    tokens.length || query.browse?.sort ? compact : undefined,
  );
  const full = db.prepare('SELECT rows.lean, assets.rest FROM rows JOIN assets USING (position) WHERE position = ?');
  const expand = (hit: CatalogAsset) => {
    const position = positions.get(hit);
    if (position === undefined) return hit;
    const row = full.get(position) as { lean: string; rest: string };
    const parsed = JSON.parse(row.lean) as Row;
    const asset = restore({ ...parsed, asset: hydrate(parsed.asset, row.rest) }, '');
    asset.usedIn = source.usedIn?.get(asset.id) ?? [];
    return asset;
  };
  return {
    ...page,
    assets: page.assets.map(expand),
    ...(page.browser
      ? {
          browser: {
            ...page.browser,
            categories: page.browser.categories.map((category) => ({
              ...category,
              samples: category.samples.map(expand),
            })),
          },
        }
      : {}),
  };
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
  if (
    (query.allowedIds !== undefined || query.allowedPacks !== undefined) &&
    !query.allowedIds?.length &&
    !query.allowedPacks?.length
  )
    return [];
  const tokenText = ` ${tokens.join(' ')} `;
  const positions = new WeakMap<CatalogAsset, number>();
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
  const source = catalogShell(root, meta);
  const shell = source.atlas!.cards;
  const catalogue = (assets: CatalogAsset[]): CatalogIndex => ({ ...source, assets });
  // A superset of searchCatalog's kind test: collections ('*') match through their member kinds.
  const kinds = !query.kind ? [] : query.kind === 'sprite' ? ['sprite', 'tile', 'sheet', '*'] : [query.kind, '*'];
  const kindFilter = kinds.length ? `kind IN (${kinds.map(() => '?').join(', ')})` : '1';
  let page: ReturnType<typeof searchCatalogPage>;
  if (tokens.length) {
    const rows = db
      .prepare(
        `SELECT position, lean FROM words CROSS JOIN rows ON rows.position = words.rowid
          WHERE words MATCH ? AND ${kindFilter} ORDER BY words.rowid`,
      )
      .iterate(catalogueFtsMatch(tokens, query), ...kinds);
    function* candidates() {
      for (const row of rows) yield parse(row);
    }
    page = searchCatalogPage(catalogue([]), query, limit, undefined, false, candidates());
  } else {
    // Without words every row ranks by (collection, status, id), so walk that order and stop after a full page.
    // The order comes from the covering index alone; rows are read by key only as the walk reaches them.
    const order = db
      .prepare(`SELECT position FROM rows WHERE ${kindFilter} ORDER BY collection, status DESC, position`)
      .iterate(...kinds) as Iterable<{ position: number }>;
    const lean = db.prepare('SELECT position, lean FROM rows WHERE position = ?');
    const assets: CatalogAsset[] = [];
    let chunk: CatalogAsset[] = [];
    for (const { position } of order) {
      chunk.push(parse(lean.get(position)));
      if (chunk.length < 2000) continue;
      assets.push(...searchCatalog(catalogue(chunk), query, false));
      chunk = [];
      if (assets.length >= limit) break;
    }
    assets.push(...searchCatalog(catalogue(chunk), query, false));
    page = searchCatalogPage(catalogue(assets), query, limit, undefined, false);
  }
  const fullAsset = db.prepare('SELECT rest FROM assets WHERE position = ?');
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
    await writeCatalogSnapshot(root, catalogue, index, started);
    rmSync(log, { force: true });
  } catch (error) {
    writeFileSync(log, `${error instanceof Error ? error.message : String(error)}\n`);
    throw error;
  }
}

/**
 * Run the rebuild in a detached process, so it finishes and saves the snapshot even when the search that started it
 * is killed by its caller's timeout (#2448). With a usable snapshot, answer as soon as the refresh is spawned.
 * With no usable snapshot, wait for this rebuild or report contention immediately.
 */
function refreshDetached(root: string, wait: boolean): Promise<'started' | 'busy' | 'unavailable'> {
  try {
    accessSync(join(root, 'index'), constants.W_OK);
  } catch {
    return Promise.resolve('unavailable');
  }
  const node = [
    process.execPath,
    fileURLToPath(new URL('../dist/catalog-refresh.js', import.meta.url)),
    root,
    // A missing snapshot is satisfied by any fresh one created before the refresh process opened it.
    String(wait ? 0 : Date.now()),
  ];
  return new Promise((resolve) => {
    const start = (command: string, args: string[], fallback?: () => void) => {
      const child = spawn(command, args, { detached: true, stdio: 'ignore' });
      child.on('error', () => (fallback ? fallback() : resolve('unavailable')));
      if (wait) child.on('exit', (code) => resolve(code === CATALOG_SEARCH_BUSY_EXIT ? 'busy' : 'started'));
      // A waiting search keeps the child referenced, or Node would exit with the search unsettled.
      else child.on('spawn', () => resolve('started')).unref();
    };
    const lock = join(root, 'index', REBUILD_LOCK);
    // The child also takes the full-search lock for hosts without flock and for in-process fallback searches.
    start('flock', ['-n', '-E', String(CATALOG_SEARCH_BUSY_EXIT), lock, ...node], () => start(node[0]!, node.slice(1)));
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
    if (!open.fresh || (open.verify && cards.length > 0 && !(await cardsUnchanged(root, cards)))) {
      const built = Number(open.meta.built);
      const failure = refreshFailure(root, built);
      const refreshing = await refreshDetached(root, false);
      process.emitWarning(
        `catalogue search snapshot built ${new Date(built).toISOString()} is stale; these results may miss recent ` +
          `library changes${refreshing === 'started' ? ' while it is rebuilt in the background' : ' (the library is read-only)'}` +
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
 * rebuild and reads its result; a read-only library is searched in memory. Competing full loads fail fast.
 */
export async function searchCatalogue(
  root: string,
  query: CatalogQuery,
  limit: number,
  matches?: Record<string, number>,
): Promise<CatalogHit[]> {
  const read = async () => {
    const open = await openSnapshot(root);
    return open && searchOpen(root, open, query, limit, matches);
  };
  const hits = await read();
  if (hits) return hits;
  const refresh = await refreshDetached(root, true);
  if (refresh !== 'unavailable') {
    const rebuilt = await read();
    if (rebuilt) return rebuilt;
    if (refresh === 'busy') throw new CatalogSearchBusyError();
  }
  return withFullCatalogSearchLock(root, async () => {
    const { index, catalogue, started } = await loadInputs(root);
    try {
      await writeCatalogSnapshot(root, catalogue, index, started);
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
  });
}

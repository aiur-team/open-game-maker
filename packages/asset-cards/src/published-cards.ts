import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import { ATLAS_COLLECTION_ID, isAtlasSpriteId } from './atlas-identity.js';
import { ID_INDEX_PATH, identityOf, openPublishedCardIndex, publishedSourcesMatch } from './id-index.js';
import { CARD_INDEX_VERSION, INDEX_PATH } from './index-constants.js';
import { libraryFromPieces, type EditorPiece, type LibrarySource } from './library.js';
import type { CardIndex, ResolvedCard } from './types.js';

type Publication = { db: DatabaseSync; stamp: string };
let lastRead: { root: string; attempted: string | undefined; publication: Publication | undefined } | undefined;

async function fileStamp(root: string, path: string): Promise<string | undefined> {
  try {
    return JSON.stringify(identityOf(await stat(join(root, path))));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function matchesCurrentJson(root: string, db: DatabaseSync): Promise<boolean> {
  const identity = db.prepare("SELECT value FROM meta WHERE key = 'identity'").get()?.value;
  return typeof identity === 'string' && identity === (await fileStamp(root, INDEX_PATH));
}

/** Observe a complete generation even if an older writer temporarily replaces the sidecar. */
async function publishedCards(root: string): Promise<Publication | undefined> {
  const stamp = await fileStamp(root, ID_INDEX_PATH);
  if (lastRead?.root === root && lastRead.attempted === stamp) return lastRead.publication;
  const db = stamp ? openPublishedCardIndex(root) : undefined;
  const publication = db && stamp ? { db, stamp } : lastRead?.root === root ? lastRead.publication : undefined;
  // An in-flight request can still hold the previous connection. Its native handle is released with that reference.
  lastRead = { root, attempted: stamp, publication };
  return publication;
}

export async function publishedCardStamp(root: string): Promise<string | undefined> {
  return (await publishedCards(root))?.stamp;
}

type PublishedSelection = {
  ids?: readonly string[];
  collectionPacks?: readonly string[];
  /** Lock writes check the selected source files against this same generation. */
  requireCurrentSources?: boolean;
};

type Payload = { data: Uint8Array };

function parsePayload({ data }: Payload): ResolvedCard {
  return JSON.parse(Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8')) as ResolvedCard;
}

/** The last complete publication. Each SQLite connection pins its generation across file replacement. */
export async function readPublishedCards(root: string, selection: PublishedSelection): Promise<CardIndex | undefined> {
  const db = (await publishedCards(root))?.db;
  if (!db) return undefined;
  try {
    const header = db.prepare("SELECT value FROM meta WHERE key = 'published'").get();
    const { version, built, vocab } = JSON.parse(String(header?.value)) as Pick<
      CardIndex,
      'version' | 'built' | 'vocab'
    >;
    if (version !== CARD_INDEX_VERSION) return undefined;
    const lookup = db.prepare(`SELECT p.data FROM cards c JOIN payloads p USING (position)
      WHERE c.id = ? ORDER BY c.position DESC LIMIT 1`);
    const byId = (id: string) => {
      const row = lookup.get(id) as Payload | undefined;
      return row && parsePayload(row);
    };
    // Collection insertion order historically followed the first occurrence of each ID.
    const collections = new Map<string, ResolvedCard>();
    const index: CardIndex = { version, built, vocab, cards: [], collections: {}, errors: [], soundSets: [] };
    for (const pack of new Set(selection.collectionPacks)) {
      const rows = db.prepare(`SELECT p.data FROM cards c JOIN payloads p USING (position)
        WHERE c.collection_pack = ? ORDER BY c.position`);
      for (const row of rows.iterate(pack)) {
        const card = parsePayload(row as Payload);
        collections.set(card.id, card);
      }
    }
    const ids = new Set(selection.ids);
    for (const id of ids) {
      const card = byId(id);
      if (card) index.cards.push(card);
    }
    for (const card of index.cards) {
      if (card.card_type === 'collection') collections.set(card.id, card);
      if (card.card_type !== 'asset' || !card.collection || collections.has(card.collection)) continue;
      const collection = byId(card.collection);
      if (collection?.card_type === 'collection') collections.set(collection.id, collection);
    }
    if ([...ids].some(isAtlasSpriteId)) {
      const atlas = byId(ATLAS_COLLECTION_ID);
      if (atlas) collections.set(atlas.id, atlas);
    }
    index.collections = Object.fromEntries(collections);
    if (selection.requireCurrentSources) {
      const sourceIds = new Set([...index.cards.map((card) => card.id), ...collections.keys()]);
      if (!(await publishedSourcesMatch(root, db, sourceIds)) || !(await matchesCurrentJson(root, db)))
        return undefined;
    }
    if (collections.has(ATLAS_COLLECTION_ID)) {
      const { cardById } = await import('./atlas.js');
      for (const id of ids) {
        if (!isAtlasSpriteId(id)) continue;
        const card = cardById(root, index, id);
        if (card && !index.cards.includes(card)) index.cards.push(card);
      }
    }
    return index;
  } catch (error) {
    if (selection.requireCurrentSources && (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Editor requests read only preprojected, placeable pieces. Full card payloads can be much larger. */
export async function readPublishedLibrary(root: string, source: LibrarySource) {
  const db = (await publishedCards(root))?.db;
  if (!db) return undefined;
  const pieces = new Map<number, EditorPiece>();
  const add = async (rows: Iterable<unknown>) => {
    for (const value of rows) {
      const { position, data } = value as { position: number; data: string };
      if (pieces.has(position)) continue;
      pieces.set(position, JSON.parse(data) as EditorPiece);
      if (pieces.size % 512 === 0) await new Promise<void>((next) => setImmediate(next));
    }
  };
  if (source.set !== undefined) {
    const rows = db.prepare('SELECT position, data FROM editor_pieces WHERE style_set = ?');
    await add(rows.iterate(source.set));
  }
  const rows = db.prepare('SELECT position, data FROM editor_pieces WHERE pack = ?');
  for (const pack of new Set(source.packs)) await add(rows.iterate(pack));
  const ordered = [...pieces].sort(([a], [b]) => a - b).map(([, piece]) => piece);
  return libraryFromPieces(ordered, source.set);
}

export async function isPublishedPublicThumbnail(root: string, hash: string): Promise<boolean> {
  const db = (await publishedCards(root))?.db;
  if (!db?.prepare('SELECT 1 FROM public_thumbs WHERE hash = ?').get(hash)) return false;
  // The preceding publication can serve browsing, but may contain a revoked grant.
  return matchesCurrentJson(root, db);
}

import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';

import { isAtlasSpriteId } from './atlas-identity.js';
import { CARD_INDEX_VERSION, INDEX_PATH } from './index-constants.js';
import { changedPacks, type LibraryStamps } from './index-stamps.js';
import type { CardIndex, ResolvedCard } from './types.js';

/**
 * Sidecar to `cards.index.json`, valid only for the exact JSON file it records (device, inode, size, times): card
 * offsets and source paths for id lookups without parsing the whole index, and the per-pack facts a partial refresh
 * needs that the index itself does not carry (#1896).
 */
export const ID_INDEX_PATH = join('index', 'cards.ids.sqlite');
const FORMAT = '2';

export type Identity = { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number };
/** Facts known while building, keyed by pack (`<top>/<id>`) or parallel to the index's arrays. */
export type BuildInfo = {
  stamps: LibraryStamps;
  packs: Record<string, { vocab: string; refs: string[] }>;
  /** Parallel to `index.cards`, `index.errors` and `index.soundSets`. */
  paths: string[];
  errorPacks: string[];
  soundSetPacks: string[];
};
export type Offset = { offset: number; length: number };

/** Build facts for an index object; spreading the index drops them, so a modified copy is written without a sidecar. */
export const buildInfo = new WeakMap<CardIndex, BuildInfo>();

export function identityOf(info: Identity): Identity {
  return { dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs };
}

export function sameIdentity(a: Identity, b: Identity): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

/** Self-contained so the writer worker can run its source text. */
export function writeSidecarFile(
  sqlite: { DatabaseSync: typeof DatabaseSync },
  fs: { renameSync: (from: string, to: string) => void; rmSync: (path: string, options: { force: boolean }) => void },
  target: string,
  temporary: string,
  rows: Array<[string, number, number, string]>,
  meta: Record<string, string>,
): void {
  const db = new sqlite.DatabaseSync(temporary);
  try {
    db.exec(`PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE cards (position INTEGER PRIMARY KEY, id TEXT NOT NULL, offset INTEGER NOT NULL,
        length INTEGER NOT NULL, path TEXT NOT NULL);
      BEGIN;`);
    const card = db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?)');
    rows.forEach(([id, offset, length, path], position) => card.run(position, id, offset, length, path));
    const put = db.prepare('INSERT INTO meta VALUES (?, ?)');
    for (const [key, value] of Object.entries(meta)) put.run(key, value);
    db.exec('CREATE INDEX cards_id ON cards (id, position); COMMIT;');
    db.close();
    fs.renameSync(temporary, target);
  } catch (error) {
    if (db.isOpen) db.close();
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

const writer = `
const { parentPort, workerData } = require('node:worker_threads');
const sqlite = require('node:sqlite');
const fs = require('node:fs');
const writeSidecarFile = ${writeSidecarFile.toString()};
const rows = [];
parentPort.on('message', (message) => {
  if (message.rows) return rows.push(...message.rows);
  try {
    writeSidecarFile(sqlite, fs, workerData.target, workerData.temporary, rows, workerData.meta);
    parentPort.postMessage({ ok: true });
  } catch (error) {
    parentPort.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
  parentPort.close();
});`;

/** Publish the sidecar for the JSON file `json` describes, after that file has been atomically installed. */
export async function writeIdIndex(
  root: string,
  index: CardIndex,
  info: BuildInfo,
  offsets: Offset[],
  json: Identity,
): Promise<void> {
  if (offsets.length !== index.cards.length || info.paths.length !== index.cards.length)
    throw new Error('sidecar rows do not match the index cards');
  const shell = Object.fromEntries(Object.entries(index).filter(([key]) => key !== 'cards' && key !== 'inputs'));
  const meta = {
    format: FORMAT,
    identity: JSON.stringify(identityOf(json)),
    shell: JSON.stringify(shell),
    stamps: JSON.stringify(info.stamps),
    packs: JSON.stringify(info.packs),
    errorPacks: JSON.stringify(info.errorPacks),
    soundSetPacks: JSON.stringify(info.soundSetPacks),
  };
  const target = join(root, ID_INDEX_PATH);
  const temporary = join(root, 'index', `.cards.ids.${process.pid}.${randomUUID()}.tmp`);
  const rows = index.cards.map(
    (card, at) =>
      [card.id, offsets[at]!.offset, offsets[at]!.length, info.paths[at]!] as [string, number, number, string],
  );
  await new Promise<void>((resolve, reject) => {
    // Off the caller's thread: 250k inserts would otherwise stall the API's event loop.
    const worker = new Worker(writer, {
      eval: true,
      execArgv: process.execArgv.filter((arg) => !arg.startsWith('--input-type')),
      workerData: { target, temporary, meta },
    });
    let finished = false;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      if (error) reject(error);
      else resolve();
    };
    worker.once('message', (message: { ok?: boolean; error?: string }) =>
      finish(message.ok ? undefined : new Error(message.error ?? 'card ID index writer failed')),
    );
    worker.once('error', finish);
    worker.once('exit', (code) => finish(new Error(`card ID index writer exited early (${code})`)));
    void (async () => {
      for (let at = 0; at < rows.length && !finished; at += 4096) {
        worker.postMessage({ rows: rows.slice(at, at + 4096) });
        await new Promise<void>((next) => setImmediate(next));
      }
      if (!finished) worker.postMessage({ done: true });
    })();
  });
}

type Sidecar = { db: DatabaseSync; meta: Map<string, string>; identity: Identity };

/** The sidecar when it belongs to the current `cards.index.json`; undefined otherwise. Caller closes `db`. */
function openSidecar(root: string, current: Identity): Sidecar | undefined {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(join(root, ID_INDEX_PATH), { readOnly: true });
    const meta = new Map(
      (db.prepare('SELECT key, value FROM meta').all() as Array<{ key: string; value: string }>).map((row) => [
        row.key,
        row.value,
      ]),
    );
    const identity = JSON.parse(meta.get('identity') ?? 'null') as Identity | null;
    if (meta.get('format') === FORMAT && identity && sameIdentity(identity, current)) return { db, meta, identity };
  } catch {
    /* A missing, damaged or older sidecar is treated as absent. */
  }
  db?.close();
  return undefined;
}

/** Build facts for the current index file (the one `current` describes), for a partial refresh. */
export function readBuildInfo(root: string, current: Identity): BuildInfo | undefined {
  const sidecar = openSidecar(root, current);
  if (!sidecar) return undefined;
  try {
    const paths = (sidecar.db.prepare('SELECT path FROM cards ORDER BY position').all() as Array<{ path: string }>).map(
      (row) => row.path,
    );
    const field = <T>(key: string) => JSON.parse(sidecar.meta.get(key)!) as T;
    return {
      stamps: field('stamps'),
      packs: field('packs'),
      paths,
      errorPacks: field('errorPacks'),
      soundSetPacks: field('soundSetPacks'),
    };
  } catch {
    return undefined;
  } finally {
    sidecar.db.close();
  }
}

/** Replace the sidecar's stamps when they differ; only after every card file was checked against the index. */
export async function restampIdIndex(root: string, current: Identity, stamps: LibraryStamps): Promise<void> {
  const text = JSON.stringify(stamps);
  const sidecar = openSidecar(root, current);
  if (!sidecar) return;
  const same = sidecar.meta.get('stamps') === text;
  sidecar.db.close();
  if (same) return;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(join(root, ID_INDEX_PATH));
    db.exec('BEGIN IMMEDIATE');
    const row = db.prepare("SELECT value FROM meta WHERE key = 'identity'").get() as { value: string } | undefined;
    if (row && sameIdentity(JSON.parse(row.value) as Identity, current))
      db.prepare("UPDATE meta SET value = ? WHERE key = 'stamps'").run(text);
    db.exec('COMMIT');
  } catch {
    /* Read-only or busy: the fast readers keep falling back until the next refresh. */
  } finally {
    db?.close();
  }
}

/**
 * Whether the current index still holds for the library: no pack's stamps changed (no card added, removed or renamed,
 * no collection card changed). Undefined when the index has no sidecar to compare with. Card files edited in place
 * are not seen here; check the cards you hand out with `cardsUnchanged`.
 */
export async function indexStampsCurrent(root: string): Promise<boolean | undefined> {
  let sidecar: Sidecar | undefined;
  try {
    sidecar = openSidecar(root, identityOf(await stat(join(root, INDEX_PATH))));
    if (!sidecar) return undefined;
    return (await changedPacks(root, JSON.parse(sidecar.meta.get('stamps')!) as LibraryStamps)).length === 0;
  } catch {
    return undefined;
  } finally {
    sidecar?.db.close();
  }
}

/** The card's source file, and its collection's when the collection is indexed, by the last card with each id. */
function sourcesOf(db: DatabaseSync, cards: readonly ResolvedCard[]): Set<string> {
  const lookup = db.prepare('SELECT path FROM cards WHERE id = ? ORDER BY position DESC LIMIT 1');
  const sources = new Set<string>();
  for (const card of cards) {
    for (const id of [card.id, card.card_type === 'asset' ? card.collection : undefined]) {
      const row = id ? (lookup.get(id) as { path: string } | undefined) : undefined;
      if (row) sources.add(row.path);
    }
  }
  return sources;
}

/** Source paths for cards whose edits must invalidate a snapshot even when they are not returned as hits. */
export function indexedCardSources(root: string, cards: readonly ResolvedCard[]): Set<string> {
  if (!cards.length) return new Set();
  let sidecar: Sidecar | undefined;
  try {
    sidecar = openSidecar(root, identityOf(statSync(join(root, INDEX_PATH))));
    return sidecar ? sourcesOf(sidecar.db, cards) : new Set();
  } catch {
    return new Set();
  } finally {
    sidecar?.db.close();
  }
}

async function newerThan(root: string, sources: Iterable<string>, built: number): Promise<boolean> {
  for (const source of sources) if ((await stat(join(root, source))).mtimeMs > built) return true;
  return false;
}

/** False when any of these cards' files, or their collections' files, changed after the current index was written. */
export async function cardsUnchanged(root: string, cards: readonly ResolvedCard[]): Promise<boolean> {
  let sidecar: Sidecar | undefined;
  try {
    sidecar = openSidecar(root, identityOf(await stat(join(root, INDEX_PATH))));
    if (!sidecar) return false;
    return !(await newerThan(root, sourcesOf(sidecar.db, cards), sidecar.identity.mtimeMs));
  } catch {
    return false;
  } finally {
    sidecar?.db.close();
  }
}

/**
 * The index restricted to the requested cards, read by offset. Falls back to the full `loadIndex` when the sidecar
 * is missing or stale, a pack changed, or a returned card's file or its collection's file is newer than the index.
 */
export async function loadIdIndex(root: string, ids: readonly string[]): Promise<CardIndex> {
  let sidecar: Sidecar | undefined;
  try {
    const path = join(root, INDEX_PATH);
    const before = identityOf(await stat(path));
    sidecar = openSidecar(root, before);
    if (!sidecar) throw new Error('no sidecar for this index');
    const shell = JSON.parse(sidecar.meta.get('shell')!) as Omit<CardIndex, 'cards'>;
    if (shell.version !== CARD_INDEX_VERSION) throw new Error('older index');
    const stamps = JSON.parse(sidecar.meta.get('stamps')!) as LibraryStamps;
    if ((await changedPacks(root, stamps)).length) throw new Error('library changed');
    const lookup = sidecar.db.prepare('SELECT offset, length FROM cards WHERE id = ? ORDER BY position DESC LIMIT 1');
    const cards: ResolvedCard[] = [];
    const file = await open(path, 'r');
    try {
      for (const id of new Set(ids)) {
        const entry = lookup.get(id) as Offset | undefined;
        if (!entry) continue;
        if (
          !Number.isSafeInteger(entry.offset) ||
          !Number.isSafeInteger(entry.length) ||
          entry.offset < 0 ||
          entry.length <= 0 ||
          entry.offset + entry.length > before.size
        )
          throw new Error('invalid card offset');
        const bytes = Buffer.alloc(entry.length);
        const { bytesRead } = await file.read(bytes, 0, entry.length, entry.offset);
        if (bytesRead !== entry.length) throw new Error('short card read');
        const card = JSON.parse(bytes.toString('utf8')) as ResolvedCard;
        if (card.id !== id) throw new Error('wrong card');
        cards.push(card);
      }
    } finally {
      await file.close();
    }
    // Directory stamps miss in-place edits, so the files behind every card handed out must predate the index.
    if (await newerThan(root, sourcesOf(sidecar.db, cards), before.mtimeMs)) throw new Error('card changed');
    if (!sameIdentity(identityOf(await stat(path)), before)) throw new Error('index replaced');
    const result: CardIndex = { ...shell, cards };
    for (const id of ids) {
      if (isAtlasSpriteId(id) && !cards.some((card) => card.id === id)) {
        const { cardById } = await import('./atlas.js');
        const atlas = cardById(root, result, id);
        if (atlas) cards.push(atlas);
      }
    }
    return result;
  } catch {
    const { loadIndex } = await import('./build.js');
    return loadIndex(root);
  } finally {
    sidecar?.db.close();
  }
}

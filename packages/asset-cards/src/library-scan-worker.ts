import { createHash } from 'node:crypto';
import { closeSync, constants, lstatSync, openSync, readFileSync, readSync, readdirSync, type Dirent } from 'node:fs';
import { basename, sep } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';

import type { ScanFound, ScanOrder } from './library-scan.js';

/*
 * One thread of the library scan (library-scan.ts). It calls the file system directly: awaiting every call cost a
 * thread switch per file, and that was most of the check's time on a busy host (#3417).
 */
const MAX_UNSIZED_BYTES = 25 * 1024 * 1024;
/** An escaped letter, digit or quote, which the card index reads and a plain text search would miss. */
const ESCAPED = /\\u00[2-7]/u;

const { places, taken, hashes, sizes } = workerData as ScanOrder;
const found: ScanFound = { places: 0, files: [], cards: [] };
const buffer = Buffer.allocUnsafe(1024 * 1024);
/** In these folders a `pack.json` or a card is a file of the pack, not a record about it. */
const isPayload = (name: string) => name === 'extracted' || name === 'originals';

function sha256(path: string): string {
  const hash = createHash('sha256');
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    for (let size = readSync(file, buffer); size > 0; size = readSync(file, buffer))
      hash.update(buffer.subarray(0, size));
  } finally {
    closeSync(file);
  }
  return hash.digest('hex');
}

/** Whether the check has to read this card properly: it names one of the hashes, or a hash manifest. */
function matters(card: string): boolean {
  for (const [, hash] of card.matchAll(/sha256:([0-9a-f]{64})/gu)) if (hashes.has(hash!)) return true;
  return card.includes('"hash_manifest"') || ESCAPED.test(card);
}

function look(path: string, name: string, payload: boolean, card: boolean): void {
  if (card && matters(readFileSync(path, 'latin1'))) found.cards.push(path);
  if (!payload && (name.endsWith('.card.json') || name === 'pack.json' || name === 'hash-manifest.txt')) return;
  const { size } = lstatSync(path);
  if (sizes ? !sizes.has(size) : size > MAX_UNSIZED_BYTES) return;
  const hash = sha256(path);
  if (hashes.has(hash)) found.files.push({ path, sha256: hash });
}

/** `depth` counts from a pack's own folder. Its cards are `collection.card.json` and everything in `cards/`. */
function walk(folder: string, depth: number, payload: boolean, cards: boolean): void {
  let entries: Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (depth === 1 && entries.some(({ name }) => name === '.indexignore')) cards = false;
  for (const entry of entries) {
    const { name } = entry;
    const path = folder + sep + name;
    if (entry.isSymbolicLink()) throw new Error('library contains a symbolic link');
    if (entry.isDirectory())
      walk(path, depth + 1, payload || isPayload(name), cards && (depth > 0 || name === 'cards'));
    else if (entry.isFile())
      look(path, name, payload, cards && (depth > 0 ? name.endsWith('.card.json') : name === 'collection.card.json'));
    else throw new Error('library contains an unsupported file');
  }
}

for (let at = Atomics.add(taken, 0, 1); at < places.length; at = Atomics.add(taken, 0, 1)) {
  const { path, folder, cards } = places[at]!;
  const payload = path.split(sep).some(isPayload);
  if (folder) walk(path, 0, payload, cards);
  else look(path, basename(path), payload, false);
  found.places++;
}
parentPort!.postMessage(found);

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { Worker } from 'node:worker_threads';

import type { DatabaseSync } from 'node:sqlite';

type Counts = { signature: string; terms: Record<string, number> };
const prepared = new Map<string, Counts>();
const warming = new Set<string>();
const recent = new Map<string, number>();

function signature(file: string): string | undefined {
  try {
    const info = statSync(file);
    const wal = existsSync(`${file}-wal`) ? statSync(`${file}-wal`) : undefined;
    return `${info.size}:${info.mtimeMs}:${wal?.size ?? 0}:${wal?.mtimeMs ?? 0}`;
  } catch {
    return undefined;
  }
}

/** Prepare exact single-term FTS counts off the request thread, retaining them across restarts. */
export function warmAtlasCounts(file: string, persist = true): void {
  const version = signature(file);
  if (!version || prepared.get(file)?.signature === version || warming.has(file)) return;
  try {
    const cached = JSON.parse(readFileSync(`${file}.counts.json`, 'utf8')) as Counts;
    if (cached.signature === version && cached.terms && typeof cached.terms === 'object') {
      prepared.set(file, cached);
      return;
    }
  } catch {
    // A missing, unreadable, or old sidecar is rebuilt below.
  }
  try {
    if (realpathSync(file) !== file) return;
    warming.add(file);
    const worker = new Worker(
      `const { parentPort, workerData } = require('node:worker_threads');
       const { DatabaseSync } = require('node:sqlite');
       const { writeFileSync, renameSync, unlinkSync } = require('node:fs');
       try {
         const db = new DatabaseSync(workerData.file, { readOnly: true });
         db.exec('CREATE VIRTUAL TABLE temp.vocab USING fts5vocab(main, sprites_fts, row)');
         const rows = db.prepare('SELECT term, doc FROM vocab').all();
         db.close();
         const data = { signature: workerData.version, terms: Object.fromEntries(rows.map(row => [row.term, row.doc])) };
         if (workerData.persist) try {
           writeFileSync(workerData.temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
           renameSync(workerData.temp, workerData.file + '.counts.json');
         } catch { try { unlinkSync(workerData.temp); } catch {} }
         parentPort.postMessage(data);
       } catch { parentPort.postMessage(null); }`,
      {
        eval: true,
        execArgv: process.execArgv.filter((arg) => !arg.startsWith('--input-type')),
        workerData: { file, version, persist, temp: `${file}.${process.pid}.${randomUUID()}.counts.tmp` },
      },
    );
    worker.once('message', (data: Counts | null) => {
      if (data && signature(file) === version) prepared.set(file, data);
      warming.delete(file);
    });
    worker.once('error', () => warming.delete(file));
    worker.once('exit', () => warming.delete(file));
    worker.unref();
  } catch {
    warming.delete(file);
  }
}

/**
 * How many sprites there are, from the first and last row number. The builder numbers them without gaps, because a row's
 * number is also its place in the picture arrays. Counting them reads a whole index of 1.4 million captions, on the thread
 * that answers requests: after a restart that kept the API from answering for minutes (#3794).
 */
export function atlasSize(db: DatabaseSync): number {
  const { first, last } = db
    .prepare('SELECT (SELECT MIN(row_id) FROM sprites) AS first, (SELECT MAX(row_id) FROM sprites) AS last')
    .get() as { first: number | null; last: number | null };
  return first === null || last === null ? 0 : last - first + 1;
}

/** Count exactly; cached FTS vocabulary avoids walking millions of postings for common words. */
export function countAtlasMatches(db: DatabaseSync, file: string, match: string): number {
  if (!match) return atlasSize(db);
  const version = signature(file);
  const cached = prepared.get(file);
  const single = /^"([a-z0-9]+)"$/.exec(match)?.[1];
  if (single && cached && cached.signature === version) {
    if (!Object.hasOwn(cached.terms, single)) return 0;
    const count = cached.terms[single];
    if (Number.isSafeInteger(count) && count! >= 0) return count!;
  }
  const alternatives = /^\("([a-z0-9]+)" OR "([a-z0-9]+)"\)$/.exec(match);
  if (alternatives && cached && cached.signature === version) {
    const first = Object.hasOwn(cached.terms, alternatives[1]!) ? cached.terms[alternatives[1]!] : 0;
    const second = Object.hasOwn(cached.terms, alternatives[2]!) ? cached.terms[alternatives[2]!] : 0;
    if (Number.isSafeInteger(first) && Number.isSafeInteger(second) && first! >= 0 && second! >= 0) {
      if (first === 0) return second!;
      if (second === 0) return first!;
    }
  }
  const key = `${file}\0${version}\0${match}`;
  const prior = recent.get(key);
  if (prior !== undefined) return prior;
  const result = db.prepare('SELECT COUNT(*) AS total FROM sprites_fts WHERE sprites_fts MATCH ?').get(match) as {
    total: number;
  };
  recent.set(key, result.total);
  if (recent.size > 128) recent.delete(recent.keys().next().value!);
  return result.total;
}

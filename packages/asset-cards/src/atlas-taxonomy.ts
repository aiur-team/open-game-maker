import { existsSync, statSync } from 'node:fs';
import { Worker } from 'node:worker_threads';

import { atlasDatabasePath } from './atlas.js';
import { MONSTER_SUBJECTS, type TaxonomyAssignment } from './taxonomy.js';

type AtlasSummary = { total: number; monsters: ReadonlySet<number> };
const cache = new Map<string, { signature: string; pending: Promise<AtlasSummary> }>();

function fileSignature(path: string): string {
  const file = statSync(path);
  const wal = existsSync(`${path}-wal`) ? statSync(`${path}-wal`) : undefined;
  return [file.ino, file.size, file.mtimeMs, file.ctimeMs, wal?.size, wal?.mtimeMs, wal?.ctimeMs].join(':');
}

export function atlasRevision(root: string): string {
  try {
    return fileSignature(atlasDatabasePath(root));
  } catch {
    return 'missing';
  }
}

/** Count the large atlas off the API event loop, coalescing requests for the same revision. */
export function atlasSummary(root: string): Promise<AtlasSummary> {
  const path = atlasDatabasePath(root);
  const signature = fileSignature(path);
  const cached = cache.get(path);
  if (cached?.signature === signature) return cached.pending;
  const pending = new Promise<AtlasSummary>((resolve, reject) => {
    const worker = new Worker(
      `const { parentPort, workerData } = require('node:worker_threads');
       const { DatabaseSync } = require('node:sqlite');
       try {
         const db = new DatabaseSync(workerData.path, { readOnly: true });
         try {
           const total = db.prepare('SELECT count(*) AS count FROM sprites').get().count;
           const rows = db.prepare('SELECT s.row_id AS id FROM sprites_fts JOIN sprites s ON s.row_id = sprites_fts.rowid WHERE sprites_fts MATCH ? AND lower(trim(s.subject)) IN (SELECT value FROM json_each(?))').all(workerData.query, JSON.stringify(workerData.subjects));
           parentPort.postMessage({ total, rows: rows.map(row => row.id) });
         } finally { db.close(); }
       } catch (error) { parentPort.postMessage({ error: String(error) }); }`,
      {
        eval: true,
        execArgv: process.execArgv.filter((arg) => !arg.startsWith('--input-type')),
        workerData: {
          path,
          query: `subject:(${MONSTER_SUBJECTS.map((subject) => `"${subject}"`).join(' OR ')})`,
          subjects: MONSTER_SUBJECTS,
        },
      },
    );
    let settled = false;
    worker.once('message', (result: { total?: number; rows?: number[]; error?: string }) => {
      settled = true;
      if (result.error || result.total === undefined || !result.rows) return reject(new Error('atlas summary failed'));
      try {
        if (fileSignature(path) !== signature) throw new Error('atlas changed during counting');
        resolve({ total: result.total, monsters: new Set(result.rows) });
      } catch (error) {
        reject(error);
      }
    });
    worker.once('error', (error) => {
      settled = true;
      reject(error);
    });
    worker.once('exit', () => {
      if (!settled) reject(new Error('atlas summary worker exited'));
    });
  }).catch((error: unknown) => {
    if (cache.get(path)?.signature === signature) cache.delete(path);
    throw error;
  });
  cache.set(path, { signature, pending });
  if (cache.size > 8) cache.delete(cache.keys().next().value!);
  return pending;
}

export function atlasAssignment(base: TaxonomyAssignment, id: string, monster: boolean): TaxonomyAssignment {
  return { ...base, id, content: monster ? 'monsters' : 'items' };
}

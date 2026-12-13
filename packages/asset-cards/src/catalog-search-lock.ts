import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';

export const CATALOG_SEARCH_BUSY_EXIT = 75;

export class CatalogSearchBusyError extends Error {
  constructor() {
    super('another asset search is loading or rebuilding this catalogue; retry when it finishes');
  }
}

/** Reserve the memory-heavy path, even for a read-only library. SQLite releases the lock if the process exits. */
export async function withFullCatalogSearchLock<T>(root: string, search: () => Promise<T>): Promise<T> {
  let canonicalRoot: string;
  try {
    canonicalRoot = realpathSync(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    canonicalRoot = resolve(root);
  }
  const key = createHash('sha256').update(canonicalRoot).digest('hex');
  const path = join(tmpdir(), `ogm-catalogue-${process.getuid?.() ?? 'local'}-${key}.sqlite`);
  const db = new DatabaseSync(path, { timeout: 0 });
  try {
    try {
      db.exec('BEGIN IMMEDIATE');
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 5) throw new CatalogSearchBusyError();
      throw error;
    }
    return await search();
  } finally {
    db.close();
  }
}

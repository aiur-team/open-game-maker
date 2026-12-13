import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { atlasDatabasePath } from './atlas.js';
import { atlasRow } from './catalog-ids.js';
import { isMonsterSubject } from './taxonomy.js';

/** Validate a bounded batch of lazy atlas IDs with one read-only lookup. */
export function existingAtlasIds(root: string, ids: readonly string[]): Set<string> {
  const rows = ids.map(atlasRow).filter((row): row is number => row !== undefined);
  const path = atlasDatabasePath(root);
  if (!rows.length || !existsSync(path)) return new Set();
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const found = new Set(
      (
        db
          .prepare('SELECT row_id AS id FROM sprites WHERE row_id IN (SELECT value FROM json_each(?))')
          .all(JSON.stringify(rows)) as { id: number }[]
      ).map(({ id }) => id),
    );
    return new Set(
      ids.filter((id) => {
        const row = atlasRow(id);
        return row !== undefined && found.has(row);
      }),
    );
  } finally {
    db.close();
  }
}

/** Classify a small explicit selection without scanning the complete atlas. */
export function atlasMonsterSubset(root: string, rows: readonly number[]): Set<number> {
  const path = atlasDatabasePath(root);
  if (!rows.length || !existsSync(path)) return new Set();
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const found = db
      .prepare('SELECT row_id AS id, subject FROM sprites WHERE row_id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(rows)) as { id: number; subject: string }[];
    return new Set(found.filter(({ subject }) => isMonsterSubject(subject)).map(({ id }) => id));
  } finally {
    db.close();
  }
}

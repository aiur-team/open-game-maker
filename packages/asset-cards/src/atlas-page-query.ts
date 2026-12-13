import { realpathSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { countAtlasMatches } from './atlas-counts.js';
import type { AtlasRow } from './atlas.js';

export function queryAtlasPage(
  db: DatabaseSync,
  databasePath: string,
  match: string,
  after: number,
  limit: number,
  includeTotal: boolean,
  allowedRows?: number[],
  excludedRows: number[] = [],
  sort?: 'az' | 'za',
): { rows: AtlasRow[]; total: number } {
  if (sort) {
    const where = [
      ...(match ? ['s.row_id IN (SELECT rowid FROM sprites_fts WHERE sprites_fts MATCH ?)'] : []),
      ...(allowedRows ? ['s.row_id IN (SELECT value FROM json_each(?))'] : []),
      ...(excludedRows.length ? ['s.row_id NOT IN (SELECT value FROM json_each(?))'] : []),
    ];
    const args = [
      ...(match ? [match] : []),
      ...(allowedRows ? [JSON.stringify(allowedRows)] : []),
      ...(excludedRows.length ? [JSON.stringify(excludedRows)] : []),
    ];
    const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const direction = sort === 'az' ? 'ASC' : 'DESC';
    const rows = db
      .prepare(
        `SELECT s.row_id AS rowId, s.caption, s.subject FROM sprites s ${filter}
       ORDER BY s.caption COLLATE NOCASE ${direction}, s.row_id LIMIT ? OFFSET ?`,
      )
      .all(...args, limit, Math.max(0, after)) as AtlasRow[];
    const total = includeTotal
      ? allowedRows || excludedRows.length
        ? Number(
            (db.prepare(`SELECT count(*) AS count FROM sprites s ${filter}`).get(...args) as { count: number }).count,
          )
        : countAtlasMatches(db, realpathSync(databasePath), match)
      : 0;
    return { rows, total };
  }
  if (allowedRows !== undefined && excludedRows.length) {
    const excluded = new Set(excludedRows);
    allowedRows = allowedRows.filter((row) => !excluded.has(row));
  }
  if (allowedRows === undefined && excludedRows.length) {
    const excluded = JSON.stringify(excludedRows);
    const rows = (
      match
        ? db
            .prepare(
              'WITH page AS (SELECT rowid, rank FROM sprites_fts WHERE sprites_fts MATCH ? AND rowid NOT IN (SELECT value FROM json_each(?)) ORDER BY rank, rowid LIMIT ? OFFSET ?) SELECT s.row_id AS rowId, s.caption, s.subject FROM page JOIN sprites s ON s.row_id = page.rowid ORDER BY page.rank, page.rowid',
            )
            .all(match, excluded, limit, Math.max(0, after))
        : db
            .prepare(
              'SELECT row_id AS rowId, caption, subject FROM sprites WHERE row_id > ? AND row_id NOT IN (SELECT value FROM json_each(?)) ORDER BY row_id LIMIT ?',
            )
            .all(after, excluded, limit)
    ) as AtlasRow[];
    const total = !includeTotal
      ? 0
      : Number(
          (
            (match
              ? db
                  .prepare(
                    'SELECT count(*) AS count FROM sprites_fts WHERE sprites_fts MATCH ? AND rowid NOT IN (SELECT value FROM json_each(?))',
                  )
                  .get(match, excluded)
              : db
                  .prepare('SELECT count(*) AS count FROM sprites WHERE row_id NOT IN (SELECT value FROM json_each(?))')
                  .get(excluded)) as { count: number }
          ).count,
        );
    return { rows, total };
  }
  const rows = (
    allowedRows !== undefined
      ? match
        ? db
            .prepare(
              'WITH page AS (SELECT rowid, rank FROM sprites_fts WHERE sprites_fts MATCH ? AND rowid IN (SELECT value FROM json_each(?)) ORDER BY rank, rowid LIMIT ? OFFSET ?) SELECT s.row_id AS rowId, s.caption, s.subject FROM page JOIN sprites s ON s.row_id = page.rowid ORDER BY page.rank, page.rowid',
            )
            .all(match, JSON.stringify(allowedRows), limit, Math.max(0, after))
        : db
            .prepare(
              'SELECT row_id AS rowId, caption, subject FROM sprites WHERE row_id > ? AND row_id IN (SELECT value FROM json_each(?)) ORDER BY row_id LIMIT ?',
            )
            .all(after, JSON.stringify(allowedRows), limit)
      : match
        ? db
            .prepare(
              'WITH page AS (SELECT rowid, rank FROM sprites_fts WHERE sprites_fts MATCH ? ORDER BY rank, rowid LIMIT ? OFFSET ?) SELECT s.row_id AS rowId, s.caption, s.subject FROM page JOIN sprites s ON s.row_id = page.rowid ORDER BY page.rank, page.rowid',
            )
            .all(match, limit, Math.max(0, after))
        : db
            .prepare('SELECT row_id AS rowId, caption, subject FROM sprites WHERE row_id > ? ORDER BY row_id LIMIT ?')
            .all(after, limit)
  ) as AtlasRow[];
  const total = includeTotal
    ? allowedRows === undefined
      ? countAtlasMatches(db, realpathSync(databasePath), match)
      : Number(
          (
            (match
              ? db
                  .prepare(
                    'SELECT count(*) AS count FROM sprites_fts WHERE sprites_fts MATCH ? AND rowid IN (SELECT value FROM json_each(?))',
                  )
                  .get(match, JSON.stringify(allowedRows))
              : db
                  .prepare('SELECT count(*) AS count FROM sprites WHERE row_id IN (SELECT value FROM json_each(?))')
                  .get(JSON.stringify(allowedRows))) as { count: number }
          ).count,
        )
    : 0;
  return { rows, total };
}

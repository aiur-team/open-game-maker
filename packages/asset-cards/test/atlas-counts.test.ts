import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterAll, describe, expect, it } from 'vitest';

import { buildAtlasDatabase } from '../src/atlas.js';
import { queryAtlasPage } from '../src/atlas-page-query.js';

const folder = mkdtempSync(join(tmpdir(), 'atlas-counts-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function atlas(name: string, sprites: string[]) {
  const file = join(folder, name);
  buildAtlasDatabase(file, { captions: sprites, subjects: sprites.map(() => 'icon'), storageFiles: [] });
  return { file, db: new DatabaseSync(file, { readOnly: true }) };
}

describe('the size of the atlas', () => {
  it.each([
    ['all of it', [], 5],
    ['without the excluded sprites, and none that it does not have', [1, 3, 99], 3],
  ])('counts %s without reading a whole table or index', (_, excluded, expected) => {
    const { file, db } = atlas(`${expected}.sqlite`, ['axe', 'bow', 'cup', 'drum', 'egg']);
    const asked: string[] = [];
    const watched = { prepare: (sql: string) => (asked.push(sql), db.prepare(sql)) } as unknown as DatabaseSync;
    expect(queryAtlasPage(watched, file, '', -1, 0, true, undefined, excluded).total).toBe(expected);
    /* The page itself walks on from its first row and stops after `limit`, so only what counts is looked at. */
    const counting = asked.filter((sql) => /count|min|max/i.test(sql));
    const plan = counting.flatMap((sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]);
    expect(plan.map(({ detail }) => detail).filter((detail) => /^SCAN sprites/.test(detail))).toEqual([]);
    expect(counting).not.toHaveLength(0);
    db.close();
  });

  it('is zero for an empty atlas', () => {
    const { file, db } = atlas('empty.sqlite', []);
    expect(queryAtlasPage(db, file, '', -1, 4, true)).toEqual({ rows: [], total: 0 });
    db.close();
  });
});

import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, linkSync, mkdirSync, openSync, statSync, unlinkSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { buildIndex, cardFileGroups } from './build.js';
import { catalogAssetVisible } from './catalog-state.js';
import { catalogTaxonomy } from './catalog-taxonomy.js';
import { atlasTaxonomy, taxonomyPackSets } from './catalog-taxonomy-data.js';
import { atlasAssignment } from './atlas-taxonomy.js';
import { loadCatalog } from './catalog-load.js';
import {
  ATLAS_COLLECTION_ID,
  ATLAS_PACK,
  ATLAS_VERSION,
  atlasDatabasePath,
  isAtlasSpriteId,
  searchAtlasPage,
} from './atlas.js';
import { captureStamps, changedPacks } from './index-stamps.js';
import { isMonsterSubject, taxonomyTreeBuilder } from './taxonomy.js';
import { libraryFileFingerprint } from './taxonomy-snapshot.js';
import type { CardIndex } from './types.js';

async function cardFingerprint(root: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const group of cardFileGroups(root)) {
    for (let at = 0; at < group.length; at += 64) {
      const paths = group.slice(at, at + 64);
      const details = await Promise.all(paths.map((path) => stat(path)));
      paths.forEach((path, index) => {
        const info = details[index]!;
        hash.update(`${path}\0${info.ino}\0${info.size}\0${info.mtimeMs}\0${info.ctimeMs}\n`);
      });
    }
  }
  return hash.digest('hex');
}

const [rootArg, outputArg] = process.argv.slice(2);
if (!rootArg || !outputArg || process.argv.length !== 4) {
  throw new Error('Usage: node taxonomy-backfill.js <assets-root> <new-output.sqlite>');
}
const root = resolve(rootArg);
const output = resolve(outputArg);
if (existsSync(output)) throw new Error('Output already exists');
mkdirSync(dirname(output), { recursive: true });
const temporary = `${output}.${randomUUID()}.tmp`;
closeSync(openSync(temporary, 'wx', 0o600));

try {
  // The first reader of a WAL atlas creates its -wal and -shm files, so read it before the first fingerprint.
  const atlasPath = atlasDatabasePath(root);
  if (existsSync(atlasPath)) {
    const reader = new DatabaseSync(atlasPath, { readOnly: true });
    reader.prepare('SELECT 1 FROM sqlite_schema').get();
    reader.close();
  }
  // A fresh, read-only build includes recent cards without rewriting the shared card index.
  console.error('taxonomy backfill: checking library inputs');
  const stamps = await captureStamps(root);
  const catalogBefore = statSync(`${root}/catalog.json`);
  const cardsBefore = await cardFingerprint(root);
  const filesBefore = await libraryFileFingerprint(root);
  console.error('taxonomy backfill: indexing cards and catalogue');
  let cards: CardIndex | undefined = await buildIndex(root);
  const catalogue = await loadCatalog(root, cards);
  const cardErrors = cards.errors.length;
  cards = undefined;
  const packSets = taxonomyPackSets();
  const builder = taxonomyTreeBuilder();
  console.error('taxonomy backfill: assigning assets');
  const db = new DatabaseSync(temporary);
  try {
    db.exec('CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID');
    db.exec('CREATE TABLE assignments (id TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID');
    db.exec('BEGIN');
    const insert = db.prepare('INSERT INTO assignments (id, value) VALUES (?, ?)');
    const atlas = catalogue.atlas;
    const collection = atlas?.cards.collections[ATLAS_COLLECTION_ID];
    const pack = catalogue.packs.find((entry) => entry.id === ATLAS_PACK);
    for (const asset of catalogue.assets) {
      if (asset.cardType === 'collection' || !catalogAssetVisible(asset)) continue;
      if (atlas && collection && pack && isAtlasSpriteId(asset.id)) continue;
      const assignment = catalogTaxonomy(asset, packSets);
      builder.add(assignment);
      insert.run(assignment.id, JSON.stringify(assignment));
    }
    if (atlas && collection && pack) {
      const path = atlasDatabasePath(root);
      if (!existsSync(path)) throw new Error('Atlas database is unavailable');
      const { total } = searchAtlasPage(root, atlas.cards, {}, -1, 1, true, true);
      if (total) {
        const base = atlasTaxonomy(collection, packSets);
        const atlasDb = new DatabaseSync(path, { readOnly: true });
        try {
          let written = 0;
          let monsters = 0;
          for (const row of atlasDb.prepare('SELECT row_id, subject FROM sprites').iterate()) {
            const id = `t1:${ATLAS_PACK}/sprites/${row.row_id}@${ATLAS_VERSION}`;
            const monster = typeof row.subject === 'string' && isMonsterSubject(row.subject);
            if (monster) monsters++;
            insert.run(id, JSON.stringify(atlasAssignment(base, id, monster)));
            written++;
          }
          if (written !== total) throw new Error('Atlas count changed during backfill');
          if (monsters) builder.add(atlasAssignment(base, base.id, true), monsters);
          if (total > monsters) builder.add(base, total - monsters);
        } finally {
          atlasDb.close();
        }
      }
    }
    const tree = builder.result();
    const report = { built: new Date().toISOString(), cardErrors, ...tree };
    console.error('taxonomy backfill: verifying library inputs');
    const catalogAfter = statSync(`${root}/catalog.json`);
    const changed: string[] = [];
    if (
      catalogBefore.ino !== catalogAfter.ino ||
      catalogBefore.size !== catalogAfter.size ||
      catalogBefore.mtimeMs !== catalogAfter.mtimeMs ||
      catalogBefore.ctimeMs !== catalogAfter.ctimeMs
    )
      changed.push('catalog.json');
    if (cardsBefore !== (await cardFingerprint(root))) changed.push('card files');
    if (filesBefore !== (await libraryFileFingerprint(root))) changed.push('pack files or atlas database');
    changed.push(...(await changedPacks(root, stamps)));
    if (changed.length)
      throw new Error(`Library changed during backfill (${changed.join(', ')}); retry with a fresh output path`);
    db.prepare('INSERT INTO metadata (key, value) VALUES (?, ?)').run('coverage', JSON.stringify(report));
    db.exec('COMMIT');
    db.close();
    const result = {
      output: report.cardErrors ? null : output,
      total: report.total,
      coverage: report.coverage,
      eligible: report.eligible,
      cardErrors: report.cardErrors,
    };
    if (report.cardErrors) {
      unlinkSync(temporary);
      process.exitCode = 1;
    } else {
      // Link is create-only: another backfill cannot overwrite a published output.
      linkSync(temporary, output);
      unlinkSync(temporary);
    }
    console.log(JSON.stringify(result));
  } catch (error) {
    try {
      db.close();
    } catch {
      /* close a failed transaction */
    }
    throw error;
  }
} catch (error) {
  try {
    unlinkSync(temporary);
  } catch {
    /* no temporary output remains */
  }
  throw error;
}

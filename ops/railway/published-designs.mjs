#!/usr/bin/env node
// Rehearsal only (#3308). A studio with #3723 keeps the design of every live version in its database, and production
// opens games with it. Until the NUC's studio does that, this writes the same rows into a copy of its database.
// usage: published-designs.mjs <copy of the database> <games root>   needs a built API (pnpm --filter @ogm/api build)
import { existsSync } from 'node:fs';
import process from 'node:process';

import { migrate, openDb } from '../../packages/db/dist/index.js';
import { FsBaseDocSource } from '../../services/api/dist/design/base-doc.js';
import { storePublishedDesigns } from '../../services/api/dist/published-design/store.js';

const stop = (message, code) => {
  console.error(`published-designs: ${message}`);
  process.exit(code);
};
const [file, gamesRoot] = process.argv.slice(2);
if (!file || !gamesRoot) stop('usage: published-designs.mjs <copy of the database> <games root>', 64);
if (!existsSync(file)) stop(`${file} is missing`, 65);
if (existsSync(`${file}-wal`)) stop(`${file} is in use; give it a copy (ogm-db snapshot)`, 65);

const { db, sqlite } = openDb(file);
migrate({ sqlite });
const failed = [];
const deps = { db, sqlite, config: { gamesRoot }, log: (line) => failed.push(line) };
await storePublishedDesigns(deps, new FsBaseDocSource(gamesRoot));
const { live, stored } = sqlite
  .prepare(
    `SELECT count(*) AS live, count(d.release_id) AS stored FROM games g
     JOIN releases r ON r.id = g.published_release_id LEFT JOIN published_designs d ON d.release_id = r.id`,
  )
  .get();
sqlite.close();
for (const { gameId, buildId } of failed) console.log(`no design for ${gameId}/${buildId}: production can't open it`);
console.log(`designs: ${stored} of ${live} live versions`);
process.exitCode = failed.length ? 1 : 0;

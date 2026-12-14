import { join } from 'node:path';
import { loadEnv } from '@ogm/config';
import { openDb } from '@ogm/db';
import { setCreatorNames } from './creator-names.js';

// Run with the API stopped. IDs are supplied by the operator after checking the production records.
const [ownerId, restoreBoundId, lokiId] = process.argv.slice(2);
if (!ownerId || !restoreBoundId || !lokiId || process.argv.length !== 5) {
  throw new Error('usage: set-creators <owner-user-id> <restorebound-game-id> <house-of-loki-game-id>');
}
const env = loadEnv('db', { OGM_DATA_DIR: { kind: 'path' } });
const { sqlite, db } = openDb(join(env.OGM_DATA_DIR, 'ogm.sqlite3'));
try {
  setCreatorNames(db, ownerId, restoreBoundId, lokiId);
  console.log(JSON.stringify({ event: 'creator-names-updated', ownerId, restoreBoundId, lokiId }));
} finally {
  sqlite.close();
}

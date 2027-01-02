import { join } from 'node:path';
import { loadEnv } from '@ogm/config';
import { openDb } from '@ogm/db';
import { readCreatorNames, setCreatorNames } from './creator-names.js';

// Run with the API stopped. The names come from the instance's own setting; without it nothing changes.
const env = loadEnv('api', {
  OGM_DATA_DIR: { kind: 'path' },
  OGM_CREATOR_NAMES: { kind: 'string', required: false },
});
const names = readCreatorNames(env.OGM_CREATOR_NAMES);
const { sqlite, db } = openDb(join(env.OGM_DATA_DIR, 'ogm.sqlite3'));
try {
  console.log(JSON.stringify({ event: 'creator-names-updated', written: setCreatorNames(db, names) }));
} finally {
  sqlite.close();
}

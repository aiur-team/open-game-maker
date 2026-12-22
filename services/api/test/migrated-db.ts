import { readFileSync } from 'node:fs';

import { migrate, openDb } from '@ogm/db';

// Applying every migration takes about 200 ms and most tests need a fresh database, so they start from a copy (#3637).
let image: Buffer | undefined;

export function migratedImage(): Buffer {
  const { sqlite } = openDb(':memory:');
  migrate({ sqlite });
  const bytes = sqlite.serialize();
  sqlite.close();
  return bytes;
}

/** A private in-memory database with every migration applied. */
export function migratedDb(): ReturnType<typeof openDb> {
  // Vitest migrates once per run (migrated-db-global.ts). The browser suite's API server runs without Vitest.
  // eslint-disable-next-line no-restricted-properties
  const file = process.env.OGM_TEST_MIGRATED_DB;
  image ??= file ? readFileSync(file) : migratedImage();
  return openDb(image);
}

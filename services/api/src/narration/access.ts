import type { BlobHash } from '@ogm/blob-store';
import type { Sqlite } from '@ogm/db';
import type { Context } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { authorizedGameById } from '../games/authorize.js';

const key = (hash: BlobHash, gameId: string) => `narration-blob:${hash}:${gameId}`;

/** A cached narration can belong to several games; keep each association independently. */
export function registerNarrationBlobs(sqlite: Sqlite, gameId: string, hashes: readonly BlobHash[]): void {
  const insert = sqlite.prepare('INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, ?)');
  sqlite.transaction(() => {
    for (const hash of hashes) insert.run(key(hash, gameId), gameId);
  })();
}

export function gameHasNarrationBlob(sqlite: Sqlite, gameId: string, hash: BlobHash): boolean {
  return !!sqlite.prepare('SELECT 1 FROM app_meta WHERE key = ? AND value = ?').get(key(hash, gameId), gameId);
}

export function isNarrationBlobAllowed(c: Context<ApiBindings>, hash: BlobHash): boolean {
  const rows = c
    .get('deps')
    .sqlite.prepare('SELECT value AS gameId FROM app_meta WHERE key LIKE ?')
    .all(`narration-blob:${hash}:%`) as { gameId: string }[];
  for (const { gameId } of rows) {
    try {
      authorizedGameById(c, 'game.edit', gameId);
      return true;
    } catch {
      // A revoked game grant or deleted game must not grant access.
    }
  }
  return false;
}

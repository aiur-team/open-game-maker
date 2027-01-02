import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AppDeps } from '../../src/app/types.js';

/** What `gm preview` leaves for a ticket: the record of its newest preview build. */
export function keepPreview(deps: AppDeps, gameId: string, ticket: string, sha: string): string {
  const buildId = `preview-${randomUUID()}`;
  const folder = join(deps.config.gamesRoot, '.previews', gameId);
  mkdirSync(folder, { recursive: true });
  const preview = { gameId, ticket, buildId, sha, answered: false, createdAt: '2026-11-20T00:00:00.000Z' };
  writeFileSync(join(folder, `${ticket}.json`), JSON.stringify(preview));
  return buildId;
}

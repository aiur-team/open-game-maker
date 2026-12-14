import { eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import { isQaUser, qaUserIds } from '../auth/qa-accounts.js';

// Whose reports a game's people never see: the QA accounts', unless the game is QA's own.
export const hiddenReporters = (db: Db, ownerId: string): Set<string> =>
  isQaUser(db, ownerId) ? new Set() : qaUserIds(db);

export function isMutedReporter(db: Db, gameId: string, reporterId: string): boolean {
  const game = db.select({ ownerId: schema.games.ownerId }).from(schema.games).where(eq(schema.games.id, gameId)).get();
  return game !== undefined && hiddenReporters(db, game.ownerId).has(reporterId);
}

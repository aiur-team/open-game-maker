import type { Db } from '@ogm/db';

import { isQaUser, qaUserIds } from '../auth/qa-accounts.js';

// Whose reports a game's people never see: the QA accounts', unless the game is QA's own.
export const hiddenReporters = (db: Db, ownerId: string): Set<string> =>
  isQaUser(db, ownerId) ? new Set() : qaUserIds(db);

import { eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { createGameRow } from '../games/games.js';
import { ensureFixedQaAccount } from './fixed-accounts.js';
import { readQaState, writeQaState, type QaState } from './state.js';

// The QA maker account (#859) owns one private game, so its session reaches that game and nothing of anyone else's.
export function ensureQaAccount(db: Db, input: Omit<Parameters<typeof ensureFixedQaAccount>[1], 'role'>): QaState {
  const { userId, email } = ensureFixedQaAccount(db, { ...input, role: 'maker' });
  const existing = readQaState(db);
  // State saved for a retired QA address is replaced: its account can no longer sign in.
  if (existing?.email === email) {
    const game = db
      .select({ id: schema.games.id })
      .from(schema.games)
      .where(eq(schema.games.id, existing.gameId))
      .get();
    if (!game) throw new HttpError(409, 'qa_game_missing');
    return existing;
  }
  const game = createGameRow(db, { ownerId: userId, title: 'QA Review', repoVisibility: 'private' });
  const state: QaState = { userId, email, gameId: game.id, decisions: [], received: [] };
  writeQaState(db, state);
  return state;
}

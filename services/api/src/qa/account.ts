import { and, eq, ne } from 'drizzle-orm';
import { gameFolder } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { isCreationRunning, provisionWithRetry } from '../game-creation/resume.js';
import { createGameRow, findGame } from '../games/games.js';
import { ensureFixedQaAccount } from './fixed-accounts.js';
import { readQaState, writeQaState, type QaState } from './state.js';

// The QA maker account (#859) owns one private game, so its session reaches that game and nothing of anyone else's.
export function ensureQaAccount(db: Db, input: Omit<Parameters<typeof ensureFixedQaAccount>[1], 'role'>): QaState {
  const { userId, email } = ensureFixedQaAccount(db, { ...input, role: 'maker' });
  const existing = readQaState(db);
  // State saved for a retired QA address is replaced: its account can no longer sign in.
  if (existing?.email === email) {
    const game = db
      .select({ ownerId: schema.games.ownerId, test: schema.games.test })
      .from(schema.games)
      .where(eq(schema.games.id, existing.gameId))
      .get();
    if (!game) throw new HttpError(409, 'qa_game_missing');
    if (existing.userId !== userId || game.ownerId !== userId || !game.test)
      throw new HttpError(409, 'qa_game_mismatch');
    return existing;
  }
  const game = createGameRow(db, { ownerId: userId, title: 'QA Review', repoVisibility: 'private' });
  const state: QaState = { userId, email, gameId: game.id, decisions: [], received: [] };
  writeQaState(db, state);
  return state;
}

/** The host editor session ensures its existing QA Review game has the same source as any newly created game. */
export async function provisionQaReviewGame(deps: AppDeps, state: QaState): Promise<void> {
  const game = findGame(deps.db, state.gameId);
  const slug = game.slug;
  if (
    !game.test ||
    game.ownerId !== state.userId ||
    slug === null ||
    slug.length > 48 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)
  )
    throw new HttpError(409, 'qa_game_mismatch');
  const folder = gameFolder(slug);
  if (game.githubPath !== null && game.githubPath !== folder) throw new HttpError(409, 'qa_game_mismatch');
  const registered = deps.db
    .select({ id: schema.games.id })
    .from(schema.games)
    .where(and(ne(schema.games.id, game.id), eq(schema.games.githubPath, folder)))
    .get();
  if (registered) throw new HttpError(409, 'qa_game_mismatch');
  if (game.repoUrl !== null) {
    const repo = `${deps.config.instanceRepo.owner}/${deps.config.instanceRepo.name}`.toLowerCase();
    if (
      game.githubPath !== folder ||
      `${game.githubOwner}/${game.githubRepo}`.toLowerCase() !== repo ||
      game.repoUrl.toLowerCase() !== `https://github.com/${repo}`
    )
      throw new HttpError(409, 'qa_game_mismatch');
    return;
  }
  if (isCreationRunning(game.id)) throw new HttpError(409, 'qa_game_provisioning_active');
  await provisionWithRetry(deps, game);
}

import { OWN_COPY_FIRST, type OwnCopyFirst, type Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { hasOwnerRights } from '../games/review-admin.js';
import type { CommitClient } from '../releases/commit-client.js';
import { codeTravels, takesCommits } from './offer-commit.js';

/**
 * Whoever may edit a game and doesn't own it hands code in for their own copy, and it reaches the original in an offer
 * (#4912). Without a copy whose code can travel, the change goes to the game as before: whether one could be made is
 * known only once it was tried.
 */
export async function requireOwnCopy(
  deps: AppDeps,
  commit: CommitClient,
  game: GameRow,
  principal: Extract<Principal, { kind: 'user' }>,
): Promise<void> {
  if (!takesCommits(game) || hasOwnerRights(deps, game, principal)) return;
  const { games } = schema;
  const copies = deps.db
    .select()
    .from(games)
    .where(and(eq(games.forkedFromGameId, game.id), eq(games.ownerId, principal.userId), isNull(games.delistedAt)))
    .orderBy(desc(games.createdAt), desc(games.id))
    .all();
  for (const copy of copies) {
    if (!(await codeTravels(deps, commit, copy, game))) continue;
    const details: OwnCopyFirst = { copy: { id: copy.id, slug: copy.slug ?? copy.id, title: copy.title } };
    throw new HttpError(409, OWN_COPY_FIRST, 'hand it in for your own copy, and offer it from there', details);
  }
}

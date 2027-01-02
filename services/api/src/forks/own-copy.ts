import { OWN_COPY_FIRST, type OwnCopyFirst, type Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { actorFromPrincipal } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { hasOwnerRights } from '../games/review-admin.js';
import { forkRefusal } from './forkable.js';
import { offersInGit, takesCommits } from './offer-commit.js';

/**
 * Whoever may edit a game and doesn't own it hands code in for their own copy, and it reaches the original in an offer
 * (#4912). Where no copy can be made, or its code could not travel, the change goes to the game as before.
 */
export function requireOwnCopy(deps: AppDeps, game: GameRow, principal: Extract<Principal, { kind: 'user' }>): void {
  if (!takesCommits(game) || hasOwnerRights(deps, game, principal)) return;
  const { games } = schema;
  const copies = deps.db
    .select()
    .from(games)
    .where(and(eq(games.forkedFromGameId, game.id), eq(games.ownerId, principal.userId), isNull(games.delistedAt)))
    .orderBy(desc(games.createdAt), desc(games.id))
    .all();
  const copy = copies.find((each) => offersInGit(each, game));
  if (!copy && (copies.length > 0 || forkRefusal(deps, game, actorFromPrincipal(principal)) !== null)) return;
  const details: OwnCopyFirst = { copy: copy ? { id: copy.id, slug: copy.slug ?? copy.id, title: copy.title } : null };
  throw new HttpError(409, OWN_COPY_FIRST, 'hand it in for your own copy, and offer it from there', details);
}

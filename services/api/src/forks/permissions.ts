import { authorize, type Actor } from '@ogm/policy';

import type { Db } from '@ogm/db';

import type { GameRow } from '../games/games.js';
import { userHasOwnerRights } from '../games/review-admin.js';

export function canManageForks(game: GameRow, actor: Actor): boolean {
  return (
    (game.ownerId === actor.userId || actor.platformRole === 'admin') &&
    authorize(actor, 'game.edit', { ownerId: game.ownerId }).ok
  );
}

export function mayOfferChange(db: Db, copy: GameRow, actor: Actor): boolean {
  return userHasOwnerRights(db, copy, actor.userId) && canManageForks(copy, actor);
}

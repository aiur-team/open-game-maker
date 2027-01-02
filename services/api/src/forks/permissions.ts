import { authorize, type Actor } from '@ogm/policy';

import type { Db } from '@ogm/db';

import { isOwner, ownerFor, type GameRow } from '../games/games.js';
import { userHasOwnerRights } from '../games/review-admin.js';

export function canManageForks(db: Db, game: GameRow, actor: Actor): boolean {
  return (
    (isOwner(db, game, actor.userId) || actor.platformRole === 'admin') &&
    authorize(actor, 'game.edit', { ownerId: ownerFor(db, game, actor.userId) }).ok
  );
}

export function mayOfferChange(db: Db, copy: GameRow, actor: Actor): boolean {
  return userHasOwnerRights(db, copy, actor.userId) && canManageForks(db, copy, actor);
}

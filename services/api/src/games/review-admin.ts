import type { Principal } from '@ogm/contracts';
import type { Db } from '@ogm/db';

import { accountRoleForUser } from '../accounts/actor.js';
import type { AppDeps } from '../app/types.js';
import { isQaUser } from '../auth/qa-accounts.js';
import { getGameAccess, isOwner, ownerCheck, ownerIds, type Owned } from './games.js';

// Maintainer is an independent break-glass role: a principal resolved before a promotion may still carry it.
export function isReviewAdmin(deps: AppDeps, principal: Extract<Principal, { kind: 'user' }>): boolean {
  if (principal.capability !== 'creator') return false;
  if (principal.platformRole === 'admin') return true;
  if (principal.platformRole !== 'maintainer') return false;
  const row = deps.sqlite
    .prepare(
      `SELECT 1 FROM user u JOIN allowed_users a ON lower(u.email) = a.email
    WHERE u.id = ? AND a.role = 'admin' LIMIT 1`,
    )
    .get(principal.userId);
  return Boolean(row);
}

/**
 * Who may do what a game's owner may: its owners and every administrator, so a game can belong to someone else while an
 * administrator keeps the same rights. An Edit grant is not enough, and the QA administrator, who only looks, never
 * counts. Whoever asks is who pays and who is named.
 */
export function hasOwnerRights(
  deps: AppDeps,
  game: Owned,
  principal: Extract<Principal, { kind: 'user' }>,
  owns = ownerCheck(deps.db, principal.userId),
): boolean {
  return owns(game) || mayChangeOwners(deps, game, principal);
}

/** Who adds and removes further owners (#5063): the main owner while a maker, and administrators. */
export function mayChangeOwners(deps: AppDeps, game: Owned, principal: Extract<Principal, { kind: 'user' }>): boolean {
  return (
    (game.ownerId === principal.userId && principal.capability === 'creator') ||
    (isReviewAdmin(deps, principal) && !isQaUser(deps.db, principal.userId))
  );
}

/** The same rule for a stored account id (a saved turn, answer or report), read from the allow list as it stands now. */
export function userHasOwnerRights(db: Db, game: Owned, userId: string): boolean {
  return isOwner(db, game, userId) || (accountRoleForUser(db, userId) === 'admin' && !isQaUser(db, userId));
}

/** Whether a stored account may edit the game as the allow list and its access list stand now: an Edit grant counts for a maker. */
export function userMayEdit(db: Db, game: Owned, userId: string): boolean {
  return (
    userHasOwnerRights(db, game, userId) ||
    (accountRoleForUser(db, userId) === 'maker' && getGameAccess(db, game.id, userId) === 'edit')
  );
}

/**
 * Who is told that a game's reviews wait: its owners, and the instance owner while they are an administrator. Other
 * administrators can answer too, but find the cards without a notification for every game.
 */
export function reviewRecipients(db: Db, game: Owned & { test: boolean }, instanceOwnerId?: string): string[] {
  const owners = ownerIds(db, game);
  const also =
    instanceOwnerId && !owners.includes(instanceOwnerId) && !game.test && userHasOwnerRights(db, game, instanceOwnerId);
  return also ? [...owners, instanceOwnerId] : owners;
}

/** Whether a "hide" row keeps this account out of the game; one never counts against an owner or an administrator. */
export function isHiddenFrom(db: Db, game: Owned, userId: string): boolean {
  return getGameAccess(db, game.id, userId) === 'hide' && !userHasOwnerRights(db, game, userId);
}

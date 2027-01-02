import { schema, type Db } from '@ogm/db';
import { and, asc, eq } from 'drizzle-orm';

import { accountRoleForUser } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { invalidateArtifactGrants } from '../artifacts/session-grants.js';
import { sessionDisplayName } from '../auth/principal.js';
import { isQaUser } from '../auth/qa-accounts.js';
import { canPlayGame } from '../forks/fork-tree.js';
import { invalidateGameRoomAccess } from '../rooms/rooms.js';
import { findGame, ownerNames, type GameRow } from './games.js';
import { mayOwnGames } from './owner.js';

const { gameOwners } = schema;
const rowOf = (gameId: string, userId: string) => and(eq(gameOwners.gameId, gameId), eq(gameOwners.userId, userId));

/** Refuses a change that may not be: the main owner's, or an account that may not own this game. */
export function checkFurtherOwner(db: Db, game: GameRow, userId: string, owns: boolean): void {
  if (userId === game.ownerId) throw new HttpError(409, 'owner_immutable');
  if (!owns) return;
  if (!mayOwnGames(db, userId)) throw new HttpError(409, 'owner_not_maker');
  // A test account reaches test games only (#2950).
  if (!game.test && isQaUser(db, userId)) throw new HttpError(409, 'test_account');
}

/** Makes an account a further owner of the game or ends that, on this server only (#5063). Says whether it changed. */
export function setFurtherOwner(db: Db, gameId: string, userId: string, owns: boolean, by: string): boolean {
  checkFurtherOwner(db, findGame(db, gameId), userId, owns);
  const row = { gameId, userId, addedBy: by, addedAt: new Date().toISOString() };
  const { changes } = owns
    ? db.insert(gameOwners).values(row).onConflictDoNothing().run()
    : db.delete(gameOwners).where(rowOf(gameId, userId)).run();
  if (changes > 0) invalidateArtifactGrants(db, 'user', userId);
  return changes > 0;
}

/** Every owner for whoever may change them, also one who lost the rights with their role and gets them back with it. */
export function ownersToChange(db: Db, game: GameRow) {
  const { owners } = ownerNames(db, game);
  const inactive = db
    .select({ userId: schema.user.id, name: schema.user.name, email: schema.user.email })
    .from(gameOwners)
    .innerJoin(schema.user, eq(schema.user.id, gameOwners.userId))
    .where(eq(gameOwners.gameId, game.id))
    .orderBy(asc(gameOwners.addedAt), asc(gameOwners.userId))
    .all()
    .filter(({ userId }) => !owners.some((owner) => owner.userId === userId))
    .map(({ userId, name, email }) => ({ userId, name: sessionDisplayName(name, email), inactive: true as const }));
  return [...owners, ...inactive];
}

/** The main owner needs no row of their own: one would outlast the next change of owner. */
export function dropOwnRow(db: Db, gameId: string, ownerId: string): void {
  db.delete(gameOwners).where(rowOf(gameId, ownerId)).run();
}

/** Somebody who was an owner leaves the game's open rooms, unless they may play it without that. */
export async function leaveRooms(deps: AppDeps, gameId: string, userId: string): Promise<void> {
  const game = findGame(deps.db, gameId);
  const platformRole = accountRoleForUser(deps.db, userId) === 'admin' ? 'admin' : 'none';
  const plays = canPlayGame(deps, game, { userId, platformRole, capability: 'creator' });
  if (!plays || (game.delistedAt !== null && platformRole === 'none'))
    await invalidateGameRoomAccess(deps, gameId, userId);
}

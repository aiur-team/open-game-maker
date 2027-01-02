import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { invalidateArtifactGrants } from '../artifacts/session-grants.js';
import { dropOwnRow } from '../games/further-owners.js';
import { findGame } from '../games/games.js';
import { mayOwnGames } from '../games/owner.js';
import { forgetSentListing } from '../promotions/listing.js';
import { sendOwner } from '../promotions/players.js';
import { refuseWhilePublishing } from './publish.js';

/**
 * Gives a game to another account (#4676): its owner and nothing else, on production and here. Production goes first:
 * the studio copies owners from there every few minutes, so a change that is only here would be undone.
 */
export async function giveGame(deps: AppDeps, gameId: string, ownerId: string) {
  const { games } = schema;
  /** The owner now. Refuses what may not change. */
  const ownerBefore = (db: Db): string => {
    if (!mayOwnGames(db, ownerId)) throw new HttpError(409, 'owner_not_maker');
    const before = findGame(db, gameId).ownerId;
    if (before !== ownerId) refuseWhilePublishing(db, eq(games.id, gameId));
    return before;
  };
  ownerBefore(deps.db);
  const production = await sendOwner(deps, gameId, ownerId);
  try {
    const previousOwnerId = deps.db.transaction(
      (transaction) => {
        const tx = transaction as unknown as Db;
        const before = ownerBefore(tx);
        if (before !== ownerId) {
          tx.update(games).set({ ownerId }).where(eq(games.id, gameId)).run();
          dropOwnRow(tx, gameId, ownerId);
          invalidateArtifactGrants(tx, 'game', gameId);
        }
        return before;
      },
      { behavior: 'immediate' },
    );
    const changed = previousOwnerId !== ownerId;
    deps.log({ event: 'game_owner', gameId, ownerId, previousOwnerId, production });
    return { gameId, ownerId, previousOwnerId, changed, production };
  } finally {
    // A list with the owner before may be on its way, and production may have a change that was refused here.
    forgetSentListing(deps);
  }
}

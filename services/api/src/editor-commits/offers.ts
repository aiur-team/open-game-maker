import { schema } from '@ogm/db';
import { and, eq, isNotNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { pauses, reasonOf, type CommitOptions } from './retry.js';

const { forkOffers } = schema;

/** The name of an offer's commit in the repositories: nothing in it says who made it. */
export const offerBranch = (offerId: string) => `offer/${offerId}`;

/** Takes declined offers out of the repositories of the original and the copy. */
export function offerDropper({ db, log }: Pick<AppDeps, 'db' | 'log'>, { commit, now = Date.now }: CommitOptions) {
  const paused = pauses(now);
  return async function dropDeclined(): Promise<void> {
    const declined = db
      .select()
      .from(forkOffers)
      .where(and(eq(forkOffers.status, 'declined'), isNotNull(forkOffers.offeredCommit)))
      .all();
    for (const { id, sourceGameId: copyId, targetGameId: gameId } of declined) {
      if (paused.holds(id)) continue;
      const reason = await commit
        .execute({ kind: 'drop_offer', gameId, copyId, offer: offerBranch(id) })
        .then(reasonOf, (error: unknown) => (error as Error).message);
      if (reason === undefined) {
        db.update(forkOffers)
          .set({ offeredCommit: null, broughtAt: null, contents: null })
          .where(eq(forkOffers.id, id))
          .run();
        paused.worked(id);
        continue;
      }
      paused.failed(id);
      log({ event: 'offer_drop_failed', gameId, offerId: id, reason });
    }
  };
}

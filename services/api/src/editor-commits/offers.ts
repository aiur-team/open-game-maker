import { schema } from '@ogm/db';
import { and, eq, isNotNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { noteAttention } from '../builds/attention.js';
import { landInGit, onTheWay } from './land-offer.js';
import { pauses, reasonOf, TOO_LONG_MS, type CommitOptions } from './retry.js';

const { designTransactions, forkOffers, mergePlans } = schema;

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

/** Merges the files of a taken offer into Main in git, once its version was merged into Main here. */
export function offerLander(deps: Pick<AppDeps, 'db' | 'log'>, options: CommitOptions) {
  const { db } = deps;
  const { commit, now = Date.now, tell = (text) => noteAttention(deps, text) } = options;
  const paused = pauses(now);
  const told = new Set<string>();
  return async function landTaken(only?: string): Promise<void> {
    const landed = db
      .select({ id: mergePlans.id, gameId: mergePlans.gameId, landedAt: designTransactions.createdAt })
      .from(mergePlans)
      .innerJoin(designTransactions, eq(designTransactions.id, mergePlans.landedTxId))
      .where(and(onTheWay, only === undefined ? undefined : eq(mergePlans.gameId, only)))
      .all();
    for (const { id, gameId, landedAt } of landed) {
      if (paused.holds(id)) continue;
      const { reason, clashes } = await landInGit(deps, { commit, tell }, id);
      if (reason === undefined) {
        paused.worked(id);
        continue;
      }
      paused.failed(id);
      /* A clash is its owner's to settle, in the app. The operator hears of what nobody settled. */
      if (told.has(id) || now() - Date.parse(landedAt) < TOO_LONG_MS) continue;
      const waits = clashes ? 'has clashed with Main for over an hour' : 'has waited over an hour for Main';
      if (await tell(`taken offer of game ${gameId} ${waits}: ${reason.slice(0, 300)}`)) told.add(id);
    }
  };
}

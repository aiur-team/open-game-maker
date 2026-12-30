import { schema } from '@ogm/db';
import { MergePlanSchema } from '@ogm/contracts';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { noteAttention } from '../builds/attention.js';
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
  const { db, log } = deps;
  const { commit, now = Date.now, tell = (text) => noteAttention(deps, text) } = options;
  const paused = pauses(now);
  const told = new Set<string>();
  return async function landTaken(only?: string): Promise<void> {
    const landed = db
      .select({
        ...{ id: mergePlans.id, gameId: mergePlans.gameId, landedAt: designTransactions.createdAt },
        sha: sql<string>`${mergePlans.planJson} ->> '$.carries.sha'`,
        plan: mergePlans.planJson,
      })
      .from(mergePlans)
      .innerJoin(designTransactions, eq(designTransactions.id, mergePlans.landedTxId))
      .where(
        and(
          isNotNull(sql`${mergePlans.planJson} ->> '$.carries.sha'`),
          isNull(sql`${mergePlans.planJson} ->> '$.carries.onMain'`),
          isNull(mergePlans.rolledBackTxId),
          only === undefined ? undefined : eq(mergePlans.gameId, only),
        ),
      )
      .all();
    for (const { id, gameId, sha, plan, landedAt } of landed) {
      if (paused.holds(id)) continue;
      let onMain: string | undefined;
      let clashes = false;
      const { carries, conflicts } = MergePlanSchema.parse(JSON.parse(plan));
      const choices = conflicts.filter(({ saved }) => saved?.kind === 'asset');
      const take = choices.flatMap(({ saved, resolution }) =>
        resolution === 'ours' ? [{ id: saved!.id, seen: saved!.seen ?? '' }] : [],
      );
      let stayed: string[] = [];
      const offer = carries?.offer ? { offer: carries.offer } : {};
      const op = { kind: 'land_offer' as const, gameId, sha, ...offer, ...(take.length ? { take } : {}) };
      const reason = await commit.execute(op).then(
        (result) => {
          if (result.ok) onMain = result.sha;
          else clashes = Boolean(result.clashes?.length);
          const kept = new Set(
            choices.filter(({ resolution }) => resolution === 'theirs').map(({ saved }) => saved!.id),
          );
          if (result.ok)
            stayed = (result.landing?.saved ?? []).map((each) => each.id).filter((each) => !kept.has(each));
          return reasonOf(result);
        },
        (error: unknown) => (error as Error).message,
      );
      if (onMain !== undefined) {
        db.update(mergePlans)
          .set({ planJson: sql`json_set(${mergePlans.planJson}, '$.carries.onMain', ${onMain})` })
          .where(eq(mergePlans.id, id))
          .run();
        paused.worked(id);
        /* Somebody chose again in Main after its owner did: the later choice stays, and is named. */
        if (stayed.length)
          await tell(
            `offer merged into Main of game ${gameId}: changed there meanwhile and kept: ${stayed.join(', ').slice(0, 300)}`,
          );
        continue;
      }
      paused.failed(id);
      log({ event: 'offer_land_failed', gameId, planId: id, reason });
      /* Trying again doesn't settle a clash with what reached Main meanwhile, and the next offers and releases wait. */
      if (told.has(id) || (!clashes && now() - Date.parse(landedAt) < TOO_LONG_MS)) continue;
      const waits = clashes ? 'clashes with Main and can’t get there by itself' : 'has waited over an hour for Main';
      if (await tell(`taken offer of game ${gameId} ${waits}: ${reason?.slice(0, 300)}`)) told.add(id);
    }
  };
}

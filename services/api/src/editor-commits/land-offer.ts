import { MergePlanSchema, clashesInGit } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { reasonOf, type CommitOptions } from './retry.js';

const { mergePlans } = schema;
const at = (key: string) => sql<string | null>`${mergePlans.planJson} ->> ${`$.carries.${key}`}`;

/** The offers that were merged into Main here and whose files git doesn't have there yet. */
export const onTheWay = and(
  ...[isNotNull(at('sha')), isNull(at('onMain'))],
  ...[isNotNull(mergePlans.landedTxId), isNull(mergePlans.rolledBackTxId)],
);

/** `reason` says why the files aren't in Main; `clashes` that trying again alone doesn't change that. */
type Landing = { reason?: string | undefined; clashes?: true };
const running = new Map<string, Promise<Landing>>();

/**
 * One try to merge an offer's files into Main in git. From before it starts until its answer is known, the plan names no
 * clash, and only a merge that names one can be undone. So neither happens during the other, also when an answer gets
 * lost: then the next try says what became of it.
 */
export function landInGit(
  deps: Pick<AppDeps, 'db' | 'log'>,
  options: Pick<Required<CommitOptions>, 'commit' | 'tell'>,
  planId: string,
): Promise<Landing> {
  const now = running.get(planId);
  if (now) return now;
  const landing = land(deps, options, planId).finally(() => running.delete(planId));
  running.set(planId, landing);
  return landing;
}

async function land(
  { db, log }: Pick<AppDeps, 'db' | 'log'>,
  { commit, tell }: Pick<Required<CommitOptions>, 'commit' | 'tell'>,
  planId: string,
): Promise<Landing> {
  const update = (planJson: SQL) =>
    db
      .update(mergePlans)
      .set({ planJson })
      .where(and(eq(mergePlans.id, planId), onTheWay))
      .returning()
      .get();
  const row = update(sql`json_remove(${mergePlans.planJson}, '$.carries.clashes')`);
  if (!row) return {};
  const { gameId } = row;
  const { carries, conflicts } = MergePlanSchema.parse(JSON.parse(row.planJson));
  const choices = conflicts.filter(({ saved }) => saved && clashesInGit(saved));
  const take = choices.flatMap(({ saved, resolution }) =>
    resolution === 'ours' ? [{ id: saved!.id, seen: saved!.seen ?? '' }] : [],
  );
  const refused = (reason: string | undefined, clashes?: true): Landing => {
    log({ event: 'offer_land_failed', gameId, planId, reason });
    return { reason, ...(clashes ? { clashes } : {}) };
  };
  let result;
  try {
    result = await commit.execute({
      ...{ kind: 'land_offer', gameId, sha: carries!.sha },
      ...(carries!.offer ? { offer: carries!.offer } : {}),
      ...(take.length ? { take } : {}),
    });
  } catch (error) {
    return refused((error as Error).message);
  }
  if (!result.ok) {
    const { clashes } = result;
    if (!clashes?.length) return refused(reasonOf(result));
    update(sql`json_set(${mergePlans.planJson}, '$.carries.clashes', json(${JSON.stringify(clashes)}))`);
    return refused(reasonOf(result), true);
  }
  update(sql`json_remove(json_set(${mergePlans.planJson}, '$.carries.onMain', ${result.sha}), '$.carries.undo')`);
  /* Somebody chose again in Main after its owner did: the later choice stays, and is named. */
  const kept = new Set(choices.filter(({ resolution }) => resolution === 'theirs').map(({ saved }) => saved!.id));
  const stayed = (result.landing?.saved ?? []).map(({ id }) => id).filter((id) => !kept.has(id));
  if (stayed.length)
    await tell(
      `offer merged into Main of game ${gameId}: changed there meanwhile and kept: ${stayed.join(', ').slice(0, 300)}`,
    );
  return {};
}

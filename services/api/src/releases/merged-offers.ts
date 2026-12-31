import { schema } from '@ogm/db';
import { eq, sql } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { readCommitPlace } from '../game-source/commit-reads.js';
import { ReleaseError } from './errors.js';

type Build = { gameId: string; gitSha: string };
type Carried = { id: string; onMain: string | null; clashes: string | null };

/**
 * What a build lacks of the offers that were merged into Main (#4912): their files may not be in the repository yet, and
 * new code or assets reach players only with a build of them, which then has to pass the input check.
 */
export async function missingOffer(
  deps: AppDeps,
  { gameId, gitSha }: Build,
): Promise<'offer_waiting' | 'offer_clashes' | 'offer_needs_build' | undefined> {
  const carried = deps.sqlite
    .prepare<[string], Carried>(
      `SELECT id, plan_json ->> '$.carries.onMain' AS onMain, plan_json ->> '$.carries.clashes' AS clashes
       FROM merge_plans
       WHERE game_id = ? AND landed_tx_id IS NOT NULL AND rolled_back_tx_id IS NULL
         AND plan_json ->> '$.carries.rebuild' = 1 AND plan_json ->> '$.carries.built' IS NULL`,
    )
    .all(gameId);
  for (const { id, onMain, clashes } of carried) {
    if (onMain === null) return clashes === null ? 'offer_waiting' : 'offer_clashes';
    if (!(await readCommitPlace(deps, gameId, gitSha, onMain)).after) return 'offer_needs_build';
    /* The next ones are made from it, so this isn't asked again. */
    deps.db
      .update(schema.mergePlans)
      .set({ planJson: sql`json_set(${schema.mergePlans.planJson}, '$.carries.built', json('true'))` })
      .where(eq(schema.mergePlans.id, id))
      .run();
  }
  return undefined;
}

export async function requireOffersBuilt(deps: AppDeps, build: Build): Promise<void> {
  const missing = await missingOffer(deps, build);
  if (missing) throw new ReleaseError(missing, 409);
}

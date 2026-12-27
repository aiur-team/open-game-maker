import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { ReleaseError } from './errors.js';
import { canAutomaticallyPublish } from './release-check-store.js';

export const SAVE_PREFIX = 'save:';
export const saveId = (buildId: string, rev: number) => `${SAVE_PREFIX}${buildId}:${rev}`;

/** Refuses to publish a design that is not the one on screen: somebody changed it, or a newer build took its place. */
export function requireShown(
  branch: { latestBuildId: string | null; headRev: number },
  buildId: string,
  rev: number | undefined,
): void {
  if (rev === undefined) return;
  if (branch.latestBuildId !== buildId) throw new ReleaseError('build_superseded', 409);
  if (branch.headRev !== rev) throw new ReleaseError('design_superseded', 409);
}

/** Asks the release check to publish exactly this revision once it passes. False when a passed check would not do that. */
export function publishWhenChecked(deps: AppDeps, gameId: string, buildId: string, rev: number): boolean {
  return deps.sqlite
    .transaction(() => {
      const build = deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
      const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
      const branch =
        build && deps.db.select().from(schema.branches).where(eq(schema.branches.id, build.branchId)).get();
      if (!build || !branch || !game || game.delistedAt !== null || !canAutomaticallyPublish(deps, game)) return false;
      requireShown(branch, buildId, rev);
      deps.db
        .insert(schema.publishChecks)
        .values({
          id: saveId(buildId, rev),
          gameId,
          gitSha: build.gitSha,
          buildId,
          surface: 'game',
          sizesJson: '[]',
          checksJson: '[]',
          result: 'passed',
          publishResult: 'pending',
          createdAt: new Date().toISOString(),
        })
        .onConflictDoUpdate({ target: schema.publishChecks.id, set: { publishResult: 'pending' } })
        .run();
      return true;
    })
    .immediate();
}

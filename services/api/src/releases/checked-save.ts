import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { ReleaseError } from './errors.js';
import type { Changelog } from './preview.js';
import { canAutomaticallyPublish, releaseCheckActor } from './release-check-store.js';

/** A publish that waits for its release check. The words are the person's own, if they changed the list. */
type Save = {
  gameId: string;
  buildId: string;
  rev: number;
  liveReleaseId?: string | null;
  actor: string;
  changelog?: Changelog;
  /** The release's scenes as they were finished at the save (`releaseScenes`). */
  scenes: string | null;
};

/** The row of a waiting save in `publish_checks`: which design it is of, and which version it takes the place of. */
const saveId = (buildId: string, rev: number, liveReleaseId: string | null) =>
  `save:${buildId}:${rev}:${liveReleaseId}`;
const wordsKey = (id: string) => `game-${id}`;

/**
 * Refuses to publish a design that is not the one on screen: somebody changed it, or a newer build took its place.
 * Asked for the last time right before anything is written to the game's repository.
 */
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
export function publishWhenChecked(deps: AppDeps, save: Save): boolean {
  const { gameId, buildId, rev, actor, changelog, scenes } = save;
  return deps.sqlite
    .transaction(() => {
      const build = deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
      const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
      const branch =
        build && deps.db.select().from(schema.branches).where(eq(schema.branches.id, build.branchId)).get();
      if (!build || !branch || !game || game.delistedAt !== null || !canAutomaticallyPublish(deps, game)) return false;
      requireShown(branch, buildId, rev);
      if (save.liveReleaseId !== undefined && save.liveReleaseId !== game.publishedReleaseId)
        throw new ReleaseError('pointer_moved', 409);
      const id = saveId(buildId, rev, game.publishedReleaseId);
      forgetEndedScenes(deps);
      deps.db
        .insert(schema.publishChecks)
        .values({
          id,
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
      deps.sqlite
        .prepare(
          'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        )
        .run(wordsKey(id), JSON.stringify({ actor, changelog, scenes }));
      return true;
    })
    .immediate();
}

/** The scenes of a save can be 2 MiB, and nobody reads them once it has ended. */
function forgetEndedScenes(deps: AppDeps): void {
  deps.sqlite
    .prepare(
      `UPDATE app_meta SET value = json_remove(value, '$.scenes')
       WHERE key >= 'game-save:' AND key < 'game-save;' AND json_type(value, '$.scenes') = 'text'
         AND NOT EXISTS (SELECT 1 FROM publish_checks p
           WHERE 'game-' || p.id = app_meta.key AND p.publish_result = 'pending')`,
    )
    .run();
}

/**
 * Ends the waiting saves that are not of the newest design or were made against another live version. What was changed
 * after a save was never meant for players, and a rollback is not to be undone by an earlier save.
 */
export function endMovedSaves<Branch extends { gameId: string; headRev: number }>(
  deps: AppDeps,
  branch: Branch,
  buildId: string,
): Branch {
  deps.sqlite
    .prepare(
      `UPDATE publish_checks SET publish_result = 'skipped'
       WHERE build_id = ? AND publish_result = 'pending' AND id LIKE 'save:%' AND id <> ?`,
    )
    .run(buildId, saveId(buildId, branch.headRev, liveRelease(deps, branch.gameId)));
  return branch;
}

/** Who publishes a build that passed its check, and with which words: those of the save that waited, if there is one. */
export function checkedBy(deps: AppDeps, gameId: string, buildId: string, rev: number) {
  const id = saveId(buildId, rev, liveRelease(deps, gameId));
  const waiting = deps.db
    .select({ id: schema.publishChecks.id })
    .from(schema.publishChecks)
    .where(and(eq(schema.publishChecks.id, id), eq(schema.publishChecks.publishResult, 'pending')))
    .get();
  const words = deps.sqlite.prepare<[string], string>('SELECT value FROM app_meta WHERE key = ?').pluck();
  const saved = waiting && words.get(wordsKey(id));
  return saved
    ? (JSON.parse(saved) as Pick<Save, 'actor' | 'changelog'> & Partial<Pick<Save, 'scenes'>>)
    : { actor: releaseCheckActor };
}

function liveRelease(deps: AppDeps, gameId: string): string | null {
  const game = deps.db
    .select({ id: schema.games.publishedReleaseId })
    .from(schema.games)
    .where(eq(schema.games.id, gameId))
    .get();
  return game?.id ?? null;
}

import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { type BaseDocSource, FsBaseDocSource, withBuildWasmRuntime } from '../design/base-doc.js';
import { publishedSnapshotWithRelease } from '../design/published-snapshot.js';
import { keepReplacedDesign } from './kept.js';

/** What the studio's design route answers for a build, as prod serves it: the release's own design. */
export async function releaseDesign(
  deps: AppDeps,
  source: BaseDocSource,
  gameId: string,
  buildId: string,
  releaseId: string,
): Promise<string> {
  const { design, branchId } = await publishedSnapshotWithRelease(deps, source, gameId, buildId, releaseId);
  return JSON.stringify(await withBuildWasmRuntime(source, gameId, { ...design, branchId }));
}

/**
 * Studio: keep the design of every game's live version in the database (#3723). Prod has neither the build folders nor
 * the draft log, so this row is the only design it can answer with. A draft or an older version is never written: the
 * snapshot is the live release's own, checked against its hash.
 */
export async function storePublishedDesigns(deps: AppDeps, source: BaseDocSource): Promise<void> {
  const stale = deps.sqlite
    .prepare<[], { gameId: string; releaseId: string; buildId: string }>(
      `SELECT g.id AS gameId, r.id AS releaseId, r.build_id AS buildId FROM games g
       JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
       LEFT JOIN published_designs d ON d.game_id = g.id WHERE d.release_id IS NOT r.id`,
    )
    .all();
  for (const { gameId, releaseId, buildId } of stale) {
    try {
      const row = {
        gameId,
        releaseId,
        buildId,
        designJson: await releaseDesign(deps, source, gameId, buildId, releaseId),
      };
      deps.db.transaction((tx) => {
        const live = tx.select({ id: schema.games.publishedReleaseId }).from(schema.games);
        if (live.where(eq(schema.games.id, gameId)).get()?.id !== releaseId) return;
        keepReplacedDesign(tx, gameId, { releaseId, buildId }, new Date());
        tx.insert(schema.publishedDesigns)
          .values(row)
          .onConflictDoUpdate({ target: schema.publishedDesigns.gameId, set: row })
          .run();
      });
    } catch {
      // Prod could not open this game. The next pass tries again.
      deps.log({ event: 'published_design_failed', gameId, releaseId, buildId });
    }
  }
}

/** Studio: run it now and every minute. That covers a publish, a restored version and an automatic step back alike. */
export function startPublishedDesigns(deps: AppDeps, intervalMs = 60_000): { stop: () => void } {
  const source = new FsBaseDocSource(deps.config.gamesRoot);
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    void storePublishedDesigns(deps, source).finally(() => {
      running = false;
    });
  };
  run();
  const timer = setInterval(run, intervalMs);
  return { stop: () => clearInterval(timer) };
}

/** The stored answer for exactly this release and build, or undefined. */
export function publishedDesign(deps: AppDeps, gameId: string, releaseId: string, buildId: string): string | undefined {
  const row = schema.publishedDesigns;
  return deps.db
    .select({ designJson: row.designJson })
    .from(row)
    .where(and(eq(row.gameId, gameId), eq(row.releaseId, releaseId), eq(row.buildId, buildId)))
    .get()?.designJson;
}

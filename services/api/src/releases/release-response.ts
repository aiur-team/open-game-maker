import type { Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import type { AppDeps } from '../app/types.js';
import { proofOf } from '../input-checks/gate.js';
import { releaseBackfills } from './changelog-backfill.js';
import { sanitizeForRepo } from './changelog-policy.js';
import { ReleaseError } from './errors.js';
import type { Changelog } from './preview.js';
import { releaseCheck, releaseFailed } from './release-check-store.js';
import { playerNotes } from './stored-notes.js';

type ReleaseRow = typeof schema.releases.$inferSelect;

type Repo = { repoVisibility: string; githubOwner: string | null; githubRepo: string | null };

/** A stored release as people may read it, with its later notes where it has some. */
export function storedRelease(deps: AppDeps, row: ReleaseRow, backfilled?: string, game?: Repo): Release {
  const stored = JSON.parse(backfilled ?? row.changelogJson) as Changelog;
  return releaseResponse(row, sanitizeForRepo(game, playerNotes(deps, row.snapshotId, stored)));
}

export function releaseResponse(
  row: ReleaseRow,
  changelog: Changelog = JSON.parse(row.changelogJson) as Changelog,
): Release {
  return {
    id: row.id,
    gameId: row.gameId,
    seq: row.seq,
    version: row.version,
    buildId: row.buildId,
    snapshotId: row.snapshotId,
    gitTag: row.gitTag,
    kind: row.kind,
    ...(row.restoresReleaseId ? { restoresReleaseId: row.restoresReleaseId } : {}),
    ...(row.predecessorReleaseId ? { predecessorReleaseId: row.predecessorReleaseId } : {}),
    changelog,
    publishedBy: row.publishedBy,
    publishedAt: row.publishedAt,
  };
}

export function listReleases(deps: AppDeps, gameId: string): Release[] {
  const backfills = releaseBackfills(deps, gameId);
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  return deps.db
    .select()
    .from(schema.releases)
    .where(eq(schema.releases.gameId, gameId))
    .orderBy(schema.releases.seq)
    .all()
    .map((row) => {
      const override = proofOf(deps, 'override', row.buildId);
      const unchecked = override && { by: override.name ?? '', reason: override.reason ?? '', at: override.at };
      return { ...storedRelease(deps, row, backfills.get(row.id), game), ...(unchecked ? { unchecked } : {}) };
    });
}

export function published(deps: AppDeps, gameId: string) {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game?.publishedReleaseId) throw new ReleaseError('not_published', 404);
  const release = deps.db.select().from(schema.releases).where(eq(schema.releases.id, game.publishedReleaseId)).get();
  if (!release || releaseCheck(deps, release.buildId) === 'failed' || releaseFailed(deps, release.id))
    throw new ReleaseError('not_published', 404);
  const supplement = deps.db
    .select({ json: schema.releaseChangelogBackfills.changelogJson })
    .from(schema.releaseChangelogBackfills)
    .where(eq(schema.releaseChangelogBackfills.releaseId, release.id))
    .get();
  const safe = storedRelease(deps, release, supplement?.json, game);
  return {
    ...safe,
    changelog: {
      ...safe.changelog,
      items: safe.changelog.items.map(({ kind, text, impact, url }) => ({
        kind,
        text,
        ...(impact ? { impact } : {}),
        ...(url ? { url } : {}),
      })),
    },
  };
}

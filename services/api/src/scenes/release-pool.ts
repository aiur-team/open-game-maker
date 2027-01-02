import { createHash } from 'node:crypto';

import { schema, type Db } from '@ogm/db';
import { and, desc, eq, inArray, lte } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { releaseFailed } from '../releases/release-check-store.js';

// The scenes that went out with a release (#3947). A release without any here plays the ones in its build's own file.

const { releases, releaseScenePools: pools } = schema;

/** How many versions of one build a game that is still running may have started on. */
export const EARLIER_POOLS = 8;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** What a release check is about: the design, and the release's own scenes when it has any. */
export const releaseHash = (designHash: string, poolJson: string | undefined) =>
  poolJson === undefined ? designHash : `${designHash}:${sha256(poolJson)}`;

export function keepReleasePool(db: Pick<Db, 'insert'>, releaseId: string, poolJson: string | undefined): void {
  if (poolJson !== undefined)
    db.insert(pools)
      .values({ releaseId, poolJson, sha256: sha256(poolJson) })
      .run();
}

/** Undefined when the release has none of its own, or is not one of this build. */
export function releasePool(db: Db, releaseId: string, buildId: string): string | undefined {
  return db
    .select({ poolJson: pools.poolJson })
    .from(pools)
    .innerJoin(releases, eq(releases.id, pools.releaseId))
    .where(and(eq(pools.releaseId, releaseId), eq(releases.buildId, buildId)))
    .get()?.poolJson;
}

/** What the live release plays: its build, and its own scenes if it has any. */
export function releasedScenes(db: Db, gameId: string): { buildId: string; poolJson?: string } | undefined {
  const live = db
    .select({ buildId: releases.buildId, poolJson: pools.poolJson })
    .from(schema.games)
    .innerJoin(releases, eq(releases.id, schema.games.publishedReleaseId))
    .leftJoin(pools, eq(pools.releaseId, releases.id))
    .where(eq(schema.games.id, gameId))
    .get();
  return live && { buildId: live.buildId, ...(live.poolJson === null ? {} : { poolJson: live.poolJson }) };
}

/** The releases players had of a build: the live one first, then the newest. One that failed its check is none. */
export function releasesOfBuild(deps: AppDeps, gameId: string, buildId: string): string[] {
  const rows = deps.db
    .select({ id: releases.id, live: schema.games.publishedReleaseId })
    .from(releases)
    .innerJoin(schema.games, eq(schema.games.id, releases.gameId))
    .where(and(eq(releases.gameId, gameId), eq(releases.buildId, buildId)))
    .orderBy(desc(releases.seq))
    .all();
  const live = rows.filter((row) => row.id === row.live);
  const others = rows.filter((row) => row.id !== row.live && !releaseFailed(deps, row.id));
  return [...live, ...others].map(({ id }) => id);
}

/**
 * The release a saved game was made on, of these newest first. One that was saved while players had the design of main
 * names none: then it is the newest that was out at that time.
 */
export function releaseOfSnapshot(deps: AppDeps, snapshotId: string, released: string[]): string | undefined {
  const saves = schema.playSnapshots;
  const saved = deps.db
    .select({ releaseId: saves.playableReleaseId, at: saves.createdAt })
    .from(saves)
    .where(eq(saves.id, snapshotId))
    .get();
  if (!saved) return undefined;
  if (saved.releaseId) return released.find((id) => id === saved.releaseId);
  const before = deps.db
    .select({ id: releases.id })
    .from(releases)
    .where(and(inArray(releases.id, released), lte(releases.publishedAt, saved.at)))
    .orderBy(desc(releases.seq))
    .get();
  return before?.id;
}

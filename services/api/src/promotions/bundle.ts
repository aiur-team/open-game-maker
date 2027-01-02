import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { manifestText, type PlanEntry } from '@ogm/asset-cdn';
import { schema, type Db } from '@ogm/db';
import { buildDir } from '@ogm/games-host/layout';
import { and, desc, eq, getTableColumns, inArray, sql, type Table } from 'drizzle-orm';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { BaseDocSource } from '../design/base-doc.js';
import { gameRow, type GameRow } from '../games/games.js';
import { mayOwnGames } from '../games/owner.js';
import { PublishedCard, storeCard } from '../games/published-card.js';
import { clearance } from '../input-checks/gate.js';
import { filesHash, readStudioProof, SignedInputProof } from '../input-checks/record.js';
import { keepReplacedDesign } from '../published-design/kept.js';
import { releaseDesign } from '../published-design/store.js';
import { packagedPool } from '../scenes/packaged-pool.js';
import { releasePool } from '../scenes/release-pool.js';
import { cardOf } from './cards.js';

/** One row of `table`, held to its own columns: a missing or wrong value is refused, an unknown column dropped. */
export function rowOf<T extends Table>(table: T): z.ZodType<T['$inferInsert']> {
  const kinds: Record<string, z.ZodType> = { string: z.string(), number: z.number(), boolean: z.boolean() };
  const shape = Object.entries(getTableColumns(table)).map(([name, column]) => {
    const value = column.enumValues?.length
      ? z.enum(column.enumValues as [string])
      : (kinds[column.dataType] ?? z.unknown());
    if (!column.notNull) return [name, value.nullish()];
    return [name, column.hasDefault ? value.optional() : value];
  });
  return z.object(Object.fromEntries(shape)) as unknown as z.ZodType<T['$inferInsert']>;
}

/** Everything prod needs to play one release of a game (#3723): the studio reads it, prod applies it at once. */
export const PromotionBundle = z.object({
  game: rowOf(schema.games),
  /** Its further owners (#5063), for a server that gets the game for the first time. */
  furtherOwners: z.array(rowOf(schema.gameOwners)).optional(),
  branches: z.array(rowOf(schema.branches)).min(1),
  build: rowOf(schema.builds),
  snapshot: rowOf(schema.overrideSnapshots),
  release: rowOf(schema.releases),
  design: z.string().min(2),
  /** The build's CDN manifest, byte for byte. */
  manifest: z.string().min(2),
  /** The creator's scenes that players get with this release (#3681, #3947), as `scene-pool.v1.json` has them. */
  scenes: z.string().min(2).optional(),
  card: PublishedCard.optional(),
  /** The studio's signed word that people may play this build (#4531). */
  inputCheck: SignedInputProof.optional(),
});
export type PromotionBundle = z.infer<typeof PromotionBundle>;

/** Studio: the newest release of `game` with that version, and the rows and the design it plays with. */
export async function readBundle(
  deps: AppDeps,
  source: BaseDocSource,
  game: GameRow,
  version: string,
): Promise<PromotionBundle> {
  const { db } = deps;
  const { branches, builds, overrideSnapshots, releases } = schema;
  const release = db
    .select()
    .from(releases)
    .where(and(eq(releases.gameId, game.id), eq(releases.version, version)))
    .orderBy(desc(releases.seq))
    .limit(1)
    .get();
  const build = release && db.select().from(builds).where(eq(builds.id, release.buildId)).get();
  const snapshot =
    release && db.select().from(overrideSnapshots).where(eq(overrideSnapshots.id, release.snapshotId)).get();
  if (!release || !build || !snapshot) throw new HttpError(404, 'release_not_found');
  const design = await releaseDesign(deps, source, game.id, build.id, release.id);
  const plan = await readFile(
    join(buildDir(deps.config.gamesRoot, game.id, build.id), 'assets', 'cache-plan.json'),
    'utf8',
  ).catch(() => undefined);
  if (!plan) throw new HttpError(409, 'build_has_no_cache_plan');
  const manifest = manifestText((JSON.parse(plan) as { entries: PlanEntry[] }).entries);
  const scenes =
    releasePool(db, release.id, build.id) ?? (await packagedPool(buildDir(deps.config.gamesRoot, game.id, build.id)));
  const used = db
    .select()
    .from(branches)
    .where(and(eq(branches.gameId, game.id), inArray(branches.id, [build.branchId, snapshot.branchId])))
    .all();
  const main = db
    .select()
    .from(branches)
    .where(and(eq(branches.gameId, game.id), eq(branches.name, 'main')))
    .get();
  const all = new Map([...used, ...(main ? [main] : [])].map((branch) => [branch.id, branch]));
  const card = await cardOf(deps, game.id, build.id);
  const inputCheck = clearance(deps, build.id)?.signed;
  const furtherOwners = db.select().from(schema.gameOwners).where(eq(schema.gameOwners.gameId, game.id)).all();
  return {
    ...{ game, branches: [...all.values()], build, snapshot, release, design, manifest },
    ...(furtherOwners.length ? { furtherOwners } : {}),
    ...(scenes ? { scenes } : {}),
    ...(card ? { card } : {}),
    ...(inputCheck ? { inputCheck } : {}),
  };
}

/** The bundle must be about one game, one build and one version, or prod would point at something else. */
export function bundleFits(bundle: PromotionBundle, gameId: string, version: string): boolean {
  const { game, branches, build, snapshot, release } = bundle;
  const branchIds = new Set(branches.map((branch) => branch.id));
  return (
    game.id === gameId &&
    release.version === version &&
    [...branches, build, snapshot, release].every((row) => row.gameId === gameId) &&
    release.buildId === build.id &&
    snapshot.buildId === build.id &&
    release.snapshotId === snapshot.id &&
    build.status === 'tested' &&
    branchIds.has(build.branchId) &&
    branchIds.has(snapshot.branchId)
  );
}

/** Prod: the studio's own word, for exactly these files, that people may play this build. */
export function bundleCleared(publicKey: string, bundle: PromotionBundle): boolean {
  const proof = readStudioProof(publicKey, bundle.inputCheck);
  return (
    proof?.passed === true &&
    proof.gameId === bundle.game.id &&
    proof.buildId === bundle.build.id &&
    proof.files === filesHash(bundle.manifest)
  );
}

/**
 * Prod: the game as the studio lists it; `keep` names columns (as undefined) that stay as they are here. A game that prod
 * delisted stays delisted, whatever the studio says. `furtherOwners` count only for a game that is new here: after that
 * prod is where owners change.
 */
export function putGame(
  db: Db,
  row: typeof schema.games.$inferInsert,
  keep: { visibility?: undefined; releaseState?: undefined; ownerId?: undefined } = {},
  furtherOwners: (typeof schema.gameOwners.$inferInsert)[] = [],
): void {
  const { games } = schema;
  // Undefined leaves a column alone: the pointer moves last, and a logo that is still being chosen stays in the studio.
  const game = { ...row, publishedReleaseId: undefined, newGameLogo: undefined };
  const isNew = !gameRow(db, row.id);
  db.insert(games)
    .values(game)
    .onConflictDoUpdate({
      target: games.id,
      set: { ...game, ...keep, delistedAt: sql`coalesce(${games.delistedAt}, excluded.delisted_at)` },
    })
    .run();
  if (!isNew) return;
  for (const owner of furtherOwners)
    if (owner.gameId === row.id && mayOwnGames(db, owner.userId)) db.insert(schema.gameOwners).values(owner).run();
}

/**
 * Prod: makes the release live. Call it inside a transaction: a game whose pointer moved before its rows arrived does
 * not open.
 */
export function applyBundle(db: Db, bundle: PromotionBundle, now: Date): void {
  const { branches, builds, games, overrideSnapshots, publishedDesigns, releases } = schema;
  const { build, snapshot, release } = bundle;
  const { id } = bundle.game;
  const live = db.select({ releaseId: games.publishedReleaseId }).from(games).where(eq(games.id, id)).get()?.releaseId;
  // A version from before a change of owner, or one on its way meanwhile, must not bring the old owner back (#4676).
  putGame(db, bundle.game, { ownerId: undefined }, bundle.furtherOwners);
  for (const branch of bundle.branches) {
    // Prod has no drafts. Where the release gate is off, main's latest build is what players get.
    const row = { ...branch, latestBuildId: branch.name === 'main' ? build.id : null };
    const { headRev, latestBuildId, status } = row;
    db.insert(branches)
      .values(row)
      .onConflictDoUpdate({ target: branches.id, set: { headRev, latestBuildId, status } })
      .run();
  }
  // The path of a folder on the studio's host says nothing here. The times are those of prod: a running game keeps its
  // files for two hours after a newer version came, and the studio may have made that one days ago.
  const stored = { ...build, artifactPath: '', artifact: 'present' as const, createdAt: now.toISOString() };
  db.insert(builds)
    .values(stored)
    .onConflictDoUpdate({ target: builds.id, set: { status: stored.status, artifact: stored.artifact } })
    .run();
  db.insert(overrideSnapshots).values(snapshot).onConflictDoNothing({ target: overrideSnapshots.id }).run();
  // Prod may have skipped versions, so the one before is the one that is live here.
  db.insert(releases)
    .values({ ...release, publishedAt: now.toISOString(), predecessorReleaseId: live ?? null })
    .onConflictDoNothing({ target: releases.id })
    .run();
  keepReplacedDesign(db, id, { releaseId: release.id, buildId: build.id }, now);
  const design = { gameId: id, releaseId: release.id, buildId: build.id, designJson: bundle.design };
  db.insert(publishedDesigns).values(design).onConflictDoUpdate({ target: publishedDesigns.gameId, set: design }).run();
  if (bundle.card) storeCard(db, id, bundle.card);
  db.update(games).set({ publishedReleaseId: release.id }).where(eq(games.id, id)).run();
}

import { schema } from '@ogm/db';
import { and, eq, sql } from 'drizzle-orm';
import type { AppDeps } from '../app/types.js';
import { currentPublishedBuild, publishedBuilds } from '../artifacts/published.js';
import type { GameRow } from '../games/games.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { releaseFailed } from '../releases/release-check-store.js';
import { currentReleaseSource } from '../releases/source-sha.js';

const SHA = /^[0-9a-f]{40}$/u;

function buildById(deps: AppDeps, id?: string | null) {
  if (!id) return undefined;
  return deps.db
    .select({
      id: schema.builds.id,
      gitSha: schema.builds.gitSha,
      status: schema.builds.status,
      createdAt: schema.builds.createdAt,
    })
    .from(schema.builds)
    .where(eq(schema.builds.id, id))
    .get();
}

function servingBuildFor(deps: AppDeps, game: GameRow, release: ReturnType<typeof currentReleaseSource>) {
  const playableBuildId = currentPublishedBuild(deps, game.id);
  // The listed Play entry can follow a released artifact even when the legacy main pointer serves a different build.
  if (
    game.visibility === 'listed' &&
    release &&
    release.buildId !== playableBuildId &&
    !releaseFailed(deps, release.id) &&
    publishedBuilds(deps).some((build) => build.game_id === game.id && build.build_id === release.buildId)
  )
    return release.buildId;
  return playableBuildId;
}

// What the host script needs to build the game at a SHA and to say what it is replacing: the game's folder in the
// instance repository, the checkout the daemon row registered and the build the main branch serves now.
export function facts(deps: AppDeps, game: GameRow) {
  const daemon = daemonRowForGame(deps.db, game.id);
  const branch = deps.db
    .select({ id: schema.branches.id, latestBuildId: schema.branches.latestBuildId })
    .from(schema.branches)
    .where(and(eq(schema.branches.gameId, game.id), eq(schema.branches.name, 'main')))
    .get();
  const build = buildById(deps, branch?.latestBuildId);
  const publishedSource = currentReleaseSource(deps, game.id, game.publishedReleaseId);
  const servingBuildId = servingBuildFor(deps, game, publishedSource);
  const serving = build?.id === servingBuildId ? build : buildById(deps, servingBuildId);
  const latestPrototypeReview = deps.db
    .select({ id: schema.reviewRounds.id, sha: schema.reviewRounds.sha, postedAt: schema.reviewRounds.postedAt })
    .from(schema.reviewRounds)
    .where(and(eq(schema.reviewRounds.gameId, game.id), eq(schema.reviewRounds.track, 'prototype-publish')))
    .orderBy(sql`julianday(${schema.reviewRounds.postedAt}) DESC`, sql`rowid DESC`)
    .get();
  const baseline = deps.db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, `review:publish-baseline:${game.id}`))
    .get();
  let lastReviewed = latestPrototypeReview;
  try {
    const saved = baseline ? (JSON.parse(baseline.value) as { sha?: unknown; at?: unknown }) : null;
    if (
      saved &&
      typeof saved.sha === 'string' &&
      SHA.test(saved.sha) &&
      typeof saved.at === 'string' &&
      (!lastReviewed || saved.at > lastReviewed.postedAt)
    )
      lastReviewed = { id: '', sha: saved.sha, postedAt: saved.at };
  } catch {
    /* Invalid baseline cannot replace a review. */
  }
  return {
    publishBindingVersion: 1,
    game: {
      id: game.id,
      slug: game.slug,
      title: game.title,
      repo: { owner: game.githubOwner, name: game.githubRepo, path: game.githubPath },
      repoVisibility: game.repoVisibility,
    },
    visibility: game.visibility,
    requireGameGrants: deps.config.requireGameGrants === true,
    instanceAudience: deps.config.instanceAudience ?? 'public',
    releaseState: game.releaseState,
    daemon: daemon
      ? {
          port: daemon.port,
          checkoutPath: daemon.checkoutPath,
          unit: daemon.unit,
          envFile: daemon.envFile,
          status: daemon.status,
        }
      : null,
    branch: branch ? { id: branch.id, name: 'main', latestBuildId: branch.latestBuildId } : null,
    build: build ?? null,
    servingBuild: serving
      ? {
          id: serving.id,
          gitSha: serving.gitSha,
          releaseId: publishedSource?.buildId === serving.id ? publishedSource.id : null,
        }
      : null,
    publishedBuild: publishedSource
      ? { releaseId: publishedSource.id, gitSha: publishedSource.sha, gitTag: publishedSource.tag }
      : null,
    latestPrototypeReview: lastReviewed ?? null,
  };
}

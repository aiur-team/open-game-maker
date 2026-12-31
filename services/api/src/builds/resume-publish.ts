import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { buildDir } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { type ReleaseRuntime, registerBuild } from '../releases/service.js';
import { PublishFailure } from './publish-failure.js';
import type { BuildReleaseNotes } from './release-notes.js';

type JobRow = typeof schema.jobs.$inferSelect;
type BuildRow = typeof schema.builds.$inferSelect;

/** Binds a publish job to its content, so that a job with this key never gets another commit or archive. */
export const publishContentKey = (jobId: string, content: string) => `publish:${jobId}:${content}`;

/**
 * The build an earlier try of this `gm publish` stored before the API restarted (#3694). A job without a content key,
 * such as a daemon's, may upload something else later, so its builds are never continued.
 */
export function storedBuild(deps: AppDeps, job: JobRow) {
  if (!job.idempotencyKey?.startsWith(publishContentKey(job.id, ''))) return undefined;
  return deps.db.select().from(schema.builds).where(eq(schema.builds.jobId, job.id)).get();
}

/** The build of a publish that stopped between its release and its answer: only the answer is left to give. */
export function releasedBuild(deps: AppDeps, job: JobRow): string | undefined {
  const stored = storedBuild(deps, job);
  if (!stored) return undefined;
  return deps.db
    .select({ buildId: schema.releases.buildId })
    .from(schema.releases)
    .where(eq(schema.releases.buildId, stored.id))
    .get()?.buildId;
}

/**
 * Makes a build that never went live ready to be uploaded again under its own id. The `.complete` marker goes first, so
 * no moment shows a build with files missing. A build stored after it stays live.
 */
async function reopenBuild(deps: AppDeps, stored: BuildRow, liveBuildId: string | null): Promise<{ id: string }> {
  const setStatus = (status: 'building' | 'failed') =>
    deps.db.update(schema.builds).set({ status }).where(eq(schema.builds.id, stored.id)).run();
  const live =
    liveBuildId && deps.db.select().from(schema.builds).where(eq(schema.builds.id, liveBuildId)).get()?.createdAt;
  if (live && live > stored.createdAt) {
    if (stored.status === 'building') setStatus('failed');
    throw new PublishFailure('build_superseded');
  }
  const directory = buildDir(deps.config.gamesRoot, stored.gameId, stored.id);
  await rm(join(directory, '.complete'), { force: true });
  await rm(directory, { recursive: true, force: true });
  setStatus('building');
  return { id: stored.id };
}

/** What a build's row says about its files. */
export async function buildFacts(manifest: { sdk: string }, files: string) {
  const { saveSchemaVersion } = manifest as Record<string, unknown>;
  const achievements = await readFile(join(files, 'achievements.json')).catch(() => Buffer.alloc(0));
  return {
    sdkVersion: manifest.sdk,
    saveSchemaVersion: Number.isSafeInteger(saveSchemaVersion) ? (saveSchemaVersion as number) : 0,
    achievementCatalogHash: createHash('sha256').update(achievements).digest('hex'),
  };
}

/** The build row a staged archive is stored under: the one an earlier try left, or a new one. */
export async function openBuild(
  deps: AppDeps,
  release: ReleaseRuntime,
  job: JobRow,
  branch: { id: string; latestBuildId: string | null },
  input: {
    stored: BuildRow | undefined;
    gitSha: string;
    manifest: { sdk: string };
    files: string;
    releaseNotes: BuildReleaseNotes | undefined;
  },
): Promise<{ id: string }> {
  if (input.stored) return reopenBuild(deps, input.stored, branch.latestBuildId);
  return registerBuild(deps, release, job.gameId, {
    branchId: branch.id,
    gitSha: input.gitSha,
    jobId: job.id,
    ...(await buildFacts(input.manifest, input.files)),
    ...(input.releaseNotes ? { releaseNotes: input.releaseNotes } : {}),
    artifactPath: join(deps.config.gamesRoot, job.gameId),
  });
}

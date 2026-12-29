import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { buildDir, markComplete, precompressBuild } from '@ogm/games-host/layout';
import { and, eq, inArray } from 'drizzle-orm';

import { budgetDefaults } from '../budget/accounts.js';
import type { AppDeps } from '../app/types.js';
import { switchBranchBuild } from '../design/reapply.js';
import { getDesignRuntime } from '../design/routes.js';
import { resolveBranch, StaleBaseRev } from '../design/store.js';
import { isTerminal } from '../jobs/state.js';
import { markTerminal } from '../jobs/spend-cap.js';
import { releaseRuntimeFor } from '../releases/routes.js';
import { checkAfterRefusal } from '../releases/refused-release.js';
import { RightsCheckUnavailable } from '../releases/rights.js';
import { publish, registerBuild, ReleaseError, updateBuild } from '../releases/service.js';
import {
  recordReleaseCheck,
  releaseCheckActor,
  releaseCheckEnabled,
  skipSupersededCandidates,
} from '../releases/release-check-store.js';
import { withArtifactMutation } from './artifact-lock.js';
import { BuildCacheError, completeBuildCache } from './cache-plan.js';
import { buildListing, carryManifestTitle } from './build-listing.js';
import { BadArchive, untarGz } from './untar.js';
import { makeDisplayImages, writePendingDisplay, type DisplayImage } from './display-images.js';
import { arrivedLate, recordLateBuild } from './newer-build.js';
import {
  LegacyAssetRightsFailure,
  legacyAssetRightsFailure,
  prepareBuildArchive,
  readJson,
} from './build-validation.js';
import { readStagedRelease } from './release-notes.js';
import { PublishFailure, uploadOrServeLocally } from './publish-failure.js';
import { releasedBuild, reopenBuild, storedBuild } from './resume-publish.js';

// Jobs whose merged PR must become a playable build before the job is done; a scope job ships no build.
export const BUILD_KINDS = ['new_game', 'feature', 'repair'] as const;

const SYSTEM_ACTOR = 'system:builder';
const SWITCH_ATTEMPTS = 3;

// `.staging` never matches the games-host id pattern, so nothing under it is ever served.
const stagingRoot = (deps: AppDeps) => join(deps.config.gamesRoot, '.staging');
const stagedDir = (deps: AppDeps, jobId: string) => join(stagingRoot(deps), jobId);
const completedRoot = (deps: AppDeps) => join(deps.config.gamesRoot, '.completed');
const displayQueue = (deps: AppDeps) => join(deps.config.gamesRoot, '.display-pending');
const displayMarker = (deps: AppDeps, buildId: string) => join(displayQueue(deps), buildId);
const jobLocks = new Map<string, Promise<void>>();

/** Settles once no upload or publish runs, so a stopping API can let them finish (#3694). */
export async function publishesIdle(): Promise<void> {
  while (jobLocks.size > 0) await Promise.all(jobLocks.values());
}

export async function withJobLock<T>(jobId: string, operation: () => Promise<T>): Promise<T> {
  const previous = jobLocks.get(jobId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  jobLocks.set(jobId, current);
  await previous;
  try {
    return await operation();
  } finally {
    if (jobLocks.get(jobId) === current) jobLocks.delete(jobId);
    release();
  }
}

function jobRow(deps: AppDeps, jobId: string) {
  return deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
}

export function awaitsBuild(deps: AppDeps, jobId: string): boolean {
  const job = jobRow(deps, jobId);
  if (job?.kind === 'new_game') {
    const planner = deps.db
      .select({ id: schema.jobTickets.issueNumber })
      .from(schema.jobTickets)
      .where(and(eq(schema.jobTickets.jobId, jobId), eq(schema.jobTickets.key, 'new-game-plan')))
      .get();
    if (planner) return false;
  }
  return job !== undefined && (BUILD_KINDS as readonly string[]).includes(job.kind) && !isTerminal(job.state);
}

// Aiur reported the run completed (its PR merged): the build may be published once it is staged.
export function runCompleted(deps: AppDeps, jobId: string): boolean {
  const row = deps.db
    .select({ lifecycle: schema.jobProjections.lifecycle })
    .from(schema.jobProjections)
    .where(eq(schema.jobProjections.jobId, jobId))
    .get();
  return row?.lifecycle === 'completed';
}

// Unpacks the hook's archive beside the games root and swaps it in whole, replacing an earlier upload.
export async function stageArtifact(
  deps: AppDeps,
  jobId: string,
  gitSha: string,
  archive: Buffer,
  checkId?: string,
): Promise<void> {
  return withJobLock(jobId, () => stageArtifactLocked(deps, jobId, gitSha, archive, checkId));
}

async function stageArtifactLocked(
  deps: AppDeps,
  jobId: string,
  gitSha: string,
  archive: Buffer,
  checkId?: string,
): Promise<void> {
  if (!awaitsBuild(deps, jobId)) throw new BadArchive('job_not_awaiting_build');
  const temporary = join(stagingRoot(deps), `.${jobId}.${randomUUID()}`);
  try {
    await mkdir(join(temporary, 'build'), { recursive: true });
    await untarGz(archive, join(temporary, 'build'));
    await writeFile(join(temporary, 'git-sha'), gitSha);
    if (checkId) await writeFile(join(temporary, 'check-id'), checkId);
    await rm(stagedDir(deps, jobId), { recursive: true, force: true });
    await rename(temporary, stagedDir(deps, jobId));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export type PublishOutcome =
  { state: 'done'; buildId: string } | { state: 'failed'; reason: string; errors?: string[] } | null;

const publishing = new Set<string>();

export const isPublishing = (jobId: string) => publishing.has(jobId);

// Publishes a staged build: register, move into `<gamesRoot>/<gameId>/<buildId>/`, write `.complete` last, switch
// the job's branch to it, mark it tested, then finish the job. A failure before the switch removes the build and fails
// the job; once the switch has committed, the branch points at the build, so it is kept and only the failure is logged.
export async function publishStaged(deps: AppDeps, jobId: string): Promise<PublishOutcome> {
  return withJobLock(jobId, () => publishStagedLocked(deps, jobId));
}

async function publishStagedLocked(deps: AppDeps, jobId: string): Promise<PublishOutcome> {
  if (publishing.has(jobId) || !awaitsBuild(deps, jobId) || !existsSync(stagedDir(deps, jobId))) return null;
  let release: ReturnType<typeof releaseRuntimeFor>;
  let design: ReturnType<typeof getDesignRuntime>;
  try {
    release = releaseRuntimeFor(deps);
    design = getDesignRuntime(deps);
  } catch {
    return null; // Routes are still being set up at startup; the sweep retries.
  }
  publishing.add(jobId);
  const job = jobRow(deps, jobId)!;
  let buildId: string | undefined;
  let target: string | undefined;
  let switched = false;
  const checkId = await readFile(join(stagedDir(deps, jobId), 'check-id'), 'utf8').catch(() => '');
  const noteCheck = (values: Partial<typeof schema.publishChecks.$inferInsert>) =>
    checkId && deps.db.update(schema.publishChecks).set(values).where(eq(schema.publishChecks.id, checkId)).run();
  try {
    const released = releasedBuild(deps, job);
    if (released) {
      noteCheck({ buildId: released, publishResult: 'published' });
      settle(deps, jobId, 'done');
      return { state: 'done', buildId: released };
    }
    if (deps.config.gameReleaseCheck && !deps.config.artifactReleaseGate)
      throw new PublishFailure('artifact_release_gate_required');
    const { staged, files, releaseNotes } = await readStagedRelease(deps, job, stagedDir(deps, jobId));
    const manifest = await prepareBuildArchive(deps, job.gameId, files);
    const saveSchemaVersion = (manifest as Record<string, unknown>).saveSchemaVersion;
    const achievements = await readFile(join(files, 'achievements.json')).catch(() => Buffer.alloc(0));
    const published = await withArtifactMutation(async () => {
      const branch = resolveBranch(deps.sqlite, job.gameId, job.branchId);
      const stored = storedBuild(deps, job);
      if (stored && stored.id === branch.latestBuildId) {
        buildId = stored.id;
        switched = true;
        return { branchId: branch.id, branchName: branch.name, buildId: stored.id };
      }
      const refusal = checkId && legacyAssetRightsFailure(deps, job, branch.name, files, releaseNotes);
      if (refusal) throw refusal;
      const previousBuildId = branch.latestBuildId;
      const gitSha = (await readFile(join(staged, 'git-sha'), 'utf8')).trim();
      if (previousBuildId && (await arrivedLate(deps, job, previousBuildId, gitSha)))
        return { supersededBy: previousBuildId };
      const build = stored
        ? await reopenBuild(deps, stored, previousBuildId)
        : registerBuild(deps, release, job.gameId, {
            branchId: branch.id,
            gitSha,
            jobId,
            sdkVersion: manifest.sdk,
            saveSchemaVersion: Number.isSafeInteger(saveSchemaVersion) ? (saveSchemaVersion as number) : 0,
            achievementCatalogHash: createHash('sha256').update(achievements).digest('hex'),
            ...(releaseNotes ? { releaseNotes } : {}),
            artifactPath: join(deps.config.gamesRoot, job.gameId),
          });
      buildId = build.id;
      const buildTarget = buildDir(deps.config.gamesRoot, job.gameId, build.id);
      target = buildTarget;
      deps.db.update(schema.builds).set({ artifactPath: buildTarget }).where(eq(schema.builds.id, build.id)).run();

      await mkdir(join(deps.config.gamesRoot, job.gameId), { recursive: true });
      await completeBuildCache({
        root: deps.config.gamesRoot,
        files,
        gameId: job.gameId,
        buildId: build.id,
        previousBuildId,
        sdkVersion: manifest.sdk,
        privateAssets: true,
        uiLibrary: manifest.uiLibrary,
      });
      await uploadOrServeLocally(deps, files, job.gameId, build.id).then(() => rename(files, buildTarget));
      await writePendingDisplay(buildTarget, manifest);
      await mkdir(displayQueue(deps), { recursive: true });
      await writeFile(displayMarker(deps, build.id), JSON.stringify({ gameId: job.gameId, buildId: build.id }));
      await markComplete(buildTarget);
      const switchTx = await switchToBuild(deps, design, job.gameId, branch.id, build.id);
      switched = true;
      return { branchId: branch.id, branchName: branch.name, buildId: build.id, switchTx };
    });
    if (published.supersededBy !== undefined) {
      noteCheck({ publishResult: 'skipped' });
      recordLateBuild(deps, job, published.supersededBy);
      settle(deps, jobId, 'done');
      return { state: 'done', buildId: published.supersededBy };
    }
    noteCheck({ buildId: published.buildId });
    const displayTarget = buildDir(deps.config.gamesRoot, job.gameId, published.buildId);
    // A listing change during build preparation can change who may play this legacy build.
    const refusal = checkId && legacyAssetRightsFailure(deps, job, published.branchName, displayTarget, releaseNotes);
    if (refusal) {
      await updateBuild(deps, release, published.buildId, 'failed');
      throw refusal;
    }
    // A continued build keeps its marker, and the sweep makes its images.
    if (published.switchTx)
      scheduleDisplayImages(deps, displayTarget, displayMarker(deps, published.buildId), manifest);
    void precompressBuild(deps.config.gamesRoot, displayTarget).catch((error: unknown) =>
      deps.log({ event: 'build_precompress_failed', buildId: published.buildId, reason: errorName(error) }),
    );
    if (published.switchTx) design.stream.publish(published.branchId, published.switchTx.transaction);
    // Old hooks can preserve an editor build without making it playable.
    await updateBuild(deps, release, published.buildId, checkId ? 'tested' : 'failed');
    const { game, branch } = buildListing(deps, job.gameId, published.branchId);
    if (checkId && branch?.name === 'main') carryManifestTitle(deps, job.gameId, manifest.title);
    let publishResult: 'pending' | 'published' | 'skipped' | 'skipped_private' | 'failed' =
      checkId &&
      game?.visibility === 'private' &&
      game.releaseState === 'released' &&
      branch?.name === 'main' &&
      awaitsBuild(deps, jobId)
        ? 'skipped_private'
        : 'skipped';
    let errors: string[] = [];
    if (!checkId && game?.visibility === 'listed' && branch?.name === 'main') {
      deps.log({
        event: 'build_auto_publish_skipped',
        jobId,
        gameId: job.gameId,
        buildId: published.buildId,
        reason: 'legacy_hook',
      });
    }
    if (checkId && branch?.name === 'main' && releaseCheckEnabled(deps)) {
      recordReleaseCheck(deps, published.buildId, 'pending');
      publishResult = 'pending';
    } else if (checkId && game?.visibility === 'listed' && branch?.name === 'main') {
      try {
        await publish(deps, release, {
          gameId: job.gameId,
          buildId: published.buildId,
          actor: releaseCheckActor,
          requireListed: true,
          activeJobId: jobId,
        });
        publishResult = 'published';
      } catch (error) {
        publishResult =
          error instanceof ReleaseError && ['game_unpublished', 'job_not_active'].includes(error.code)
            ? 'skipped'
            : 'failed';
        errors = gateErrors(error);
        deps.log({
          event: 'build_auto_publish_failed',
          jobId,
          gameId: job.gameId,
          buildId: published.buildId,
          reason: errorName(error),
          ...(error instanceof RightsCheckUnavailable && error.cliPath ? { cliPath: error.cliPath } : {}),
          /* The name alone hid which release gate refused (restorebound, 2026-11-29). */
          ...(error instanceof ReleaseError ? { code: error.code, ...(error.payload ?? {}) } : {}),
        });
      }
    }
    noteCheck({ publishResult });
    if (publishResult === 'pending') skipSupersededCandidates(deps, published.branchId);
    else if (publishResult !== 'published') checkAfterRefusal(deps, job.gameId, published.branchId);

    if (publishResult === 'failed') {
      settle(deps, jobId, 'failed', errors);
      return { state: 'failed', reason: 'auto_publish_failed', errors };
    }

    settle(deps, jobId, 'done');
    deps.log({ event: 'build_published', jobId, gameId: job.gameId, buildId: published.buildId });
    return { state: 'done', buildId: published.buildId };
  } catch (error) {
    const validationError = error instanceof PublishFailure || error instanceof BuildCacheError;
    const reason = validationError ? error.message : errorName(error);
    noteCheck({ publishResult: 'failed' });
    checkAfterRefusal(deps, job.gameId, job.branchId);
    if (switched && buildId && !(error instanceof LegacyAssetRightsFailure)) {
      settle(deps, jobId, 'done');
      deps.log({ event: 'build_publish_incomplete', jobId, gameId: job.gameId, buildId, reason });
      return { state: 'done', buildId };
    }
    if (!switched && target) await rm(target, { recursive: true, force: true }).catch(() => undefined);
    if (!switched && buildId) await rm(displayMarker(deps, buildId), { force: true }).catch(() => undefined);
    if (!switched && buildId) await updateBuild(deps, release, buildId, 'failed').catch(() => undefined);
    settle(deps, jobId, 'failed', [validationError ? reason : 'build_publish_failed']);
    deps.log({ event: 'build_publish_failed', jobId, gameId: job.gameId, reason });
    return { state: 'failed', reason };
  } finally {
    await rm(stagedDir(deps, jobId), { recursive: true, force: true });
    publishing.delete(jobId);
  }
}

type DisplayManifest = {
  images?: Record<string, { variants?: Record<string, string> }>;
  logo?: string;
  logoInArt?: boolean;
  loading?: { portrait?: string; landscape: string };
  uiLibrary?: string;
  genres?: string[];
  description?: string;
  tags?: string[];
  sharedUrls?: Record<string, string>;
};
const deriving = new Set<string>();

function scheduleDisplayImages(
  deps: AppDeps,
  target: string,
  marker: string,
  manifest: DisplayManifest,
  attempted = new Set<string>(),
): void {
  // Limit expensive encoders to one build at a time; the sweep picks up the remainder.
  if (deriving.size > 0) return;
  deriving.add(target);
  void writeDisplayImages(target, manifest)
    .then(() => rm(marker, { force: true }))
    .catch((error: unknown) => deps.log({ event: 'build_display_images_failed', reason: errorName(error) }))
    .finally(() => {
      deriving.delete(target);
      attempted.add(marker);
      void retryDisplayImages(deps, attempted).catch((error: unknown) =>
        deps.log({ event: 'build_display_images_failed', reason: errorName(error) }),
      );
    });
}

// Only pending markers are revisited after a restart or encoder failure.
async function retryDisplayImages(deps: AppDeps, attempted = new Set<string>()): Promise<void> {
  const entries = await readdir(displayQueue(deps), { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (deriving.size > 0) break;
    if (!entry.isFile()) continue;
    const marker = join(displayQueue(deps), entry.name);
    if (attempted.has(marker)) continue;
    const pending = await readJson(marker);
    if (!pending || typeof pending !== 'object' || !('gameId' in pending) || !('buildId' in pending)) continue;
    if (typeof pending.gameId !== 'string' || pending.buildId !== entry.name) continue;
    let target: string;
    try {
      target = buildDir(deps.config.gamesRoot, pending.gameId, entry.name);
    } catch {
      continue;
    }
    if (
      !(await access(join(target, '.complete')).then(
        () => true,
        () => false,
      ))
    )
      continue;
    const metadata = await readJson(join(target, '.ogm-display.json'));
    if (metadata && typeof metadata === 'object' && 'pending' in metadata && metadata.pending === true)
      scheduleDisplayImages(deps, target, marker, metadata as DisplayManifest, attempted);
    else if (metadata && typeof metadata === 'object' && 'partial' in metadata && metadata.partial === true) {
      // A partial sidecar keeps the manifest's slot images under slotImages; `images` there is the display media.
      const { slotImages, ...rest } = metadata as DisplayManifest & { slotImages?: DisplayManifest['images'] };
      scheduleDisplayImages(deps, target, marker, { ...rest, images: slotImages }, attempted);
    } else if (metadata && typeof metadata === 'object' && 'images' in metadata) await rm(marker, { force: true });
  }
}

// Publish the metadata atomically only after every referenced variant exists. Until then readers use originals.
// The list's card art (thumbnail and logo) is published first: a build's loading screens can take the encoder many
// minutes, and until its card art has variants every phone downloads the multi-megabyte originals.
async function writeDisplayImages(target: string, manifest: DisplayManifest): Promise<void> {
  const current = await readJson(join(target, '.ogm-display.json'));
  let cards =
    current && typeof current === 'object' && 'partial' in current && current.partial === true && 'images' in current
      ? (current.images as Record<string, DisplayImage>)
      : undefined;
  const build = { kept: target };
  cards ??= await publishDisplayImages(target, manifest, {}, await makeDisplayImages(build, manifest.logo), true);
  const rest = await makeDisplayImages(
    build,
    manifest.logo,
    manifest.loading
      ? [...(manifest.loading.portrait ? [manifest.loading.portrait] : []), manifest.loading.landscape]
      : [],
    Object.values(manifest.images ?? {}).flatMap((slot) =>
      Object.entries(slot.variants ?? {}).flatMap(([viewport, path]) => (viewport === 'handheld-4x3' ? [] : [path])),
    ),
    Object.keys(cards),
  );
  await publishDisplayImages(target, manifest, cards, rest, false);
}

async function publishDisplayImages(
  target: string,
  manifest: DisplayManifest,
  published: Record<string, DisplayImage>,
  fresh: Record<string, DisplayImage>,
  partial: boolean,
): Promise<Record<string, DisplayImage>> {
  const images = { ...published, ...fresh };
  const temporary = join(target, `.ogm-display-${randomUUID()}.tmp`);
  try {
    await writeFile(
      temporary,
      JSON.stringify({
        logo: manifest.logo,
        logoInArt: manifest.logoInArt,
        loading: manifest.loading,
        uiLibrary: manifest.uiLibrary,
        genres: manifest.genres,
        description: manifest.description,
        tags: manifest.tags,
        sharedUrls: manifest.sharedUrls,
        slotImages: manifest.images,
        images,
        ...(partial ? { partial: true } : {}),
      }),
    );
    await rename(temporary, join(target, '.ogm-display.json'));
  } finally {
    await rm(temporary, { force: true });
  }
  return images;
}

// A creator's edit landing while the switch computes moves the branch head; recompute against the new head.
async function switchToBuild(
  deps: AppDeps,
  design: ReturnType<typeof getDesignRuntime>,
  gameId: string,
  branchId: string,
  buildId: string,
) {
  for (let attempt = 1; ; attempt += 1) {
    const branch = resolveBranch(deps.sqlite, gameId, branchId);
    try {
      return await switchBranchBuild(deps.sqlite, design.source, branch, buildId, { actor: SYSTEM_ACTOR, token: 0 });
    } catch (error) {
      if (!(error instanceof StaleBaseRev) || attempt === SWITCH_ATTEMPTS) throw error;
    }
  }
}

// The Aiur feed's terminal verdict for a run. A build job is done only once its merged build is playable, so a
// completed run hands it to the publisher (or leaves it for the upload or the sweep) instead of finishing it.
export function finishRun(deps: AppDeps, jobId: string, state: 'done' | 'failed' | 'cancelled'): void {
  if (state === 'done' && awaitsBuild(deps, jobId)) {
    publishStaged(deps, jobId).catch((error: unknown) =>
      deps.log({ event: 'build_publish_failed', jobId, reason: errorName(error) }),
    );
  } else markTerminal(lifecycle(deps), jobId, state, { deferRelease: true });
}

// Fails build jobs whose run completed `graceMs` ago without a build arriving, and drops staging left by jobs that
// ended some other way. The grace starts when the sweep first sees the completed run (a marker file), because the
// projection row's `updated_at` keeps moving with every poll.
export async function sweepBuilds(deps: AppDeps, graceMs: number, now = new Date()): Promise<void> {
  await retryDisplayImages(deps);
  const completed = deps.db
    .select({ jobId: schema.jobs.id, gameId: schema.jobs.gameId, state: schema.jobs.state })
    .from(schema.jobs)
    .innerJoin(schema.jobProjections, eq(schema.jobProjections.jobId, schema.jobs.id))
    .where(and(inArray(schema.jobs.kind, [...BUILD_KINDS]), eq(schema.jobProjections.lifecycle, 'completed')))
    .all();
  await mkdir(completedRoot(deps), { recursive: true });
  for (const job of completed) {
    if (isTerminal(job.state) || publishing.has(job.jobId) || !awaitsBuild(deps, job.jobId)) continue;
    try {
      if (existsSync(stagedDir(deps, job.jobId))) {
        await publishStaged(deps, job.jobId);
        continue;
      }
      const marker = join(completedRoot(deps), job.jobId);
      const seenAt = await readFile(marker, 'utf8').catch(() => null);
      if (seenAt === null) {
        await writeFile(marker, now.toISOString());
        continue;
      }
      const seen = Date.parse(seenAt);
      if (Number.isNaN(seen)) {
        await writeFile(marker, now.toISOString());
        continue;
      }
      if (now.getTime() - seen < graceMs) continue;
      markTerminal(lifecycle(deps), job.jobId, 'failed', { deferRelease: true });
      deps.log({ event: 'build_publish_failed', jobId: job.jobId, gameId: job.gameId, reason: 'build_not_received' });
    } catch (error) {
      deps.log({ event: 'build_sweep_failed', jobId: job.jobId, reason: errorName(error) });
    }
  }
  for (const [root, entry] of [
    ...(await readdir(stagingRoot(deps)).catch(() => [])).map((entry) => [stagingRoot(deps), entry] as const),
    ...(await readdir(completedRoot(deps)).catch(() => [])).map((entry) => [completedRoot(deps), entry] as const),
  ]) {
    // `.<jobId>.<uuid>` is an upload being unpacked; one older than the grace was cut off by a crash.
    const jobId = entry.startsWith('.') ? entry.slice(1).split('.')[0]! : entry;
    const abandoned = entry.startsWith('.')
      ? now.getTime() - (await stat(join(root, entry)).catch(() => ({ mtimeMs: now.getTime() }))).mtimeMs > graceMs
      : !awaitsBuild(deps, jobId) && !publishing.has(jobId);
    if (abandoned) await rm(join(root, entry), { recursive: true, force: true });
  }
}

export function startBuildSweep(deps: AppDeps, options: { graceMs: number; intervalMs: number }): () => void {
  const timer = setInterval(() => {
    sweepBuilds(deps, options.graceMs).catch((error: unknown) =>
      deps.log({ event: 'build_sweep_failed', reason: errorName(error) }),
    );
  }, options.intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

// A job cancelled while its build was publishing has already ended; its terminal state stands.
function settle(deps: AppDeps, jobId: string, state: 'done' | 'failed', failureReasons?: readonly string[]): void {
  try {
    // The operator polls by job ID after losing the upload response, so keep the same refusal on the job.
    if (state === 'failed' && failureReasons && awaitsBuild(deps, jobId))
      deps.db
        .update(schema.jobs)
        .set({ failureReasons: JSON.stringify(failureReasons) })
        .where(eq(schema.jobs.id, jobId))
        .run();
    markTerminal(lifecycle(deps), jobId, state, { deferRelease: true });
  } catch (error) {
    deps.log({ event: 'build_job_not_settled', jobId, state, reason: errorName(error) });
  }
}

// One line per refused item: `auto_publish_failed` alone hid restorebound's missing files for days (#1786).
function gateErrors(error: unknown): string[] {
  if (!(error instanceof ReleaseError))
    return [error instanceof Error ? `${error.name}: ${error.message}` : errorName(error)];
  const payload = error.payload;
  const reasons = payload ? ('rights' in payload ? payload.rights : payload.verdict.reasons) : [];
  return reasons.length ? reasons.map((r) => (r.path ? `${r.path}: ${r.detail}` : r.detail)) : [error.code];
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown_error';
}

function lifecycle(deps: AppDeps) {
  return { db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults: budgetDefaults(deps) };
}

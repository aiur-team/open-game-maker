import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CdnPublishError,
  cdnTargetFromEnv,
  publishBuildObjects,
  publishFrameObjects,
  updateReport,
  type CdnTarget,
  type UpdateReport,
} from '@ogm/asset-cdn';
import { frameFiles } from '@ogm/games-host/frame-files';
import { buildDir } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { isStopped } from '../costs/stops.js';
import { noteAttention } from './attention.js';
import { mayUseCdn } from './cdn-games.js';

export class PublishFailure extends Error {}

/** The asset CDN did not take the build. Nothing is wrong with the build itself. */
export class CdnStoreFailure extends PublishFailure {}

const STORE_FAULTS = ['head_failed', 'upload_failed', 'head_missing', 'head_mismatch'];

/** The frame runtime the games host serves, or undefined when this host has no built bundle. */
export async function frameRuntime(deps: Pick<AppDeps, 'frameRuntimeSource'>): Promise<string | undefined> {
  if (deps.frameRuntimeSource !== undefined) return deps.frameRuntimeSource || undefined;
  try {
    return await readFile(fileURLToPath(import.meta.resolve('@gm/host/frame-runtime-bundle')), 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Uploads and HEAD-verifies the build's referenced objects on the asset CDN before the caller flips the live pointer,
 * then the files a frame needs besides them and the ref the games Worker serves the build by (#3324). The ref goes last,
 * so a build that is only partly uploaded never counts as there. Throws on any failure. No CDN configured: nothing to do.
 */
export async function uploadBuildObjects(
  deps: Pick<AppDeps, 'assetCdn' | 'frameRuntimeSource' | 'log'> & { config: Pick<AppDeps['config'], 'gamesRoot'> },
  files: string,
  gameId: string,
  buildId: string,
): Promise<{ uploaded: string[]; present: string[] } | undefined> {
  let target: CdnTarget | undefined;
  try {
    target = deps.assetCdn ?? cdnTargetFromEnv('api');
  } catch (error) {
    // Names which setting is wrong; config errors carry names and reasons, never values.
    deps.log({ event: 'cdn_config_invalid', reason: (error as Error).message });
    throw new PublishFailure('cdn_config_invalid');
  }
  if (!target) return undefined;
  try {
    const sharedRoot = join(deps.config.gamesRoot, '_a');
    const { manifest, uploaded, present } = await publishBuildObjects(target, files, sharedRoot);
    const runtimeSource = await frameRuntime(deps);
    // Without the runtime the ref has no entry and prod could not play this build: keep the old one live.
    if (!runtimeSource) throw new CdnPublishError('frame_runtime_missing');
    await publishFrameObjects(target, files, { gameId, buildId, manifest, runtimeSource, sharedRoot, frameFiles });
    return { uploaded, present };
  } catch (error) {
    if (error instanceof CdnPublishError && STORE_FAULTS.includes(error.code)) {
      throw new CdnStoreFailure(`cdn_${error.code}`);
    }
    throw new PublishFailure(`cdn_${error instanceof CdnPublishError ? error.code : 'upload_failed'}`);
  }
}

/**
 * A player's device keeps each file by its hash, so a new version may cost only what changed (#4105). Every publish
 * logs what somebody who has the live version downloads, and stops when that includes a file that did not change. Going
 * back to an earlier version never stops for that: its build can't be made again, and a download is better than no way back.
 */
async function checkUpdate(
  deps: AppDeps,
  files: string,
  gameId: string,
  buildId: string,
  goingBack: boolean,
): Promise<void> {
  const live = currentPublishedBuild(deps, gameId);
  if (!live || live === buildId) return;
  const { gamesRoot } = deps.config;
  // The runtime is the platform's file, the same in both.
  const version = (root: string, id: string) => ({
    root,
    build: { gameId, buildId: id, runtimeSource: '', sharedRoot: join(gamesRoot, '_a'), frameFiles },
  });
  let report: UpdateReport;
  try {
    report = await updateReport(version(buildDir(gamesRoot, gameId, live), live), version(files, buildId));
  } catch (error) {
    // The live version's files may be gone, or from before cache plans.
    deps.log({ event: 'game_update_not_compared', gameId, buildId, reason: (error as Error).message });
    return;
  }
  const { again, ...size } = report;
  deps.log({ event: 'game_update_size', gameId, buildId, from: live, ...size, again: again.slice(0, 20) });
  if (again.length && !goingBack) throw new PublishFailure('unchanged_files_downloaded_again');
}

/**
 * The upload before a build goes live, for the games that may leave this host. When the store still fails after its
 * retries, the build goes live anyway: without its ref the games Worker does not know it, so frames get it from the games
 * host. So it does while an admin has stopped uploads (#3721). The log and the attention file name it for a repeat. A build that is wrong in itself, or a wrong CDN setup, still throws.
 */
export async function uploadOrServeLocally(
  deps: AppDeps,
  files: string,
  gameId: string,
  buildId: string,
  goingBack = false,
): Promise<void> {
  await checkUpdate(deps, files, gameId, buildId, goingBack);
  if (!mayUseCdn(deps.db, gameId, 'build')) return;
  try {
    if (isStopped(deps.db, 'cloudflare')) throw new CdnStoreFailure('cdn_paused_by_admin');
    await uploadBuildObjects(deps, files, gameId, buildId);
  } catch (error) {
    if (!(error instanceof CdnStoreFailure)) throw error;
    deps.log({ event: 'cdn_upload_incomplete', gameId, buildId, reason: error.message });
    await noteAttention(
      deps,
      `asset-cdn: ${buildId} of ${gameId} is live from this host only (${error.message}); repeat its upload`,
    );
  }
}

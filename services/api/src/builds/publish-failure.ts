import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CdnPublishError,
  cdnTargetFromEnv,
  publishBuildObjects,
  publishFrameObjects,
  type CdnTarget,
} from '@ogm/asset-cdn';
import { frameFiles } from '@ogm/games-host/frame-files';

import type { AppDeps } from '../app/types.js';

export class PublishFailure extends Error {}

/** The frame runtime the games host serves, or undefined when this host has no built bundle. */
async function frameRuntime(deps: Pick<AppDeps, 'frameRuntimeSource'>): Promise<string | undefined> {
  if (deps.frameRuntimeSource !== undefined) return deps.frameRuntimeSource || undefined;
  try {
    return await readFile(fileURLToPath(import.meta.resolve('@gm/host/frame-runtime-bundle')), 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Uploads and HEAD-verifies the build's referenced objects on the asset CDN before the caller flips the live pointer,
 * then the files a frame needs besides them and the ref the games Worker serves the build by (#3324). A failure
 * refuses the publish, so the previous build stays live. No CDN configured: nothing to do.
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
    throw new PublishFailure(`cdn_${error instanceof CdnPublishError ? error.code : 'upload_failed'}`);
  }
}

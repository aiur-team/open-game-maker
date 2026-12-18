import { join } from 'node:path';

import { CdnPublishError, cdnTargetFromEnv, publishBuildObjects, type CdnTarget } from '@ogm/asset-cdn';

import type { AppDeps } from '../app/types.js';

export class PublishFailure extends Error {}

/**
 * Uploads and HEAD-verifies the build's referenced objects on the asset CDN before the caller flips the live pointer.
 * A failure refuses the publish, so the previous build stays live. No CDN configured: nothing to do.
 */
export async function uploadBuildObjects(deps: AppDeps, files: string): Promise<void> {
  let target: CdnTarget | undefined;
  try {
    target = deps.assetCdn ?? cdnTargetFromEnv('api');
  } catch (error) {
    // Names which setting is wrong; config errors carry names and reasons, never values.
    deps.log({ event: 'cdn_config_invalid', reason: (error as Error).message });
    throw new PublishFailure('cdn_config_invalid');
  }
  if (!target) return;
  try {
    await publishBuildObjects(target, files, join(deps.config.gamesRoot, '_a'));
  } catch (error) {
    throw new PublishFailure(`cdn_${error instanceof CdnPublishError ? error.code : 'upload_failed'}`);
  }
}

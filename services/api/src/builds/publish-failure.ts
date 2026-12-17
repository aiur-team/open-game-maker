import { join } from 'node:path';

import { CdnPublishError, FsCdnTarget, publishBuildObjects } from '@ogm/asset-cdn';
import { loadEnv } from '@ogm/config';

import type { AppDeps } from '../app/types.js';

export class PublishFailure extends Error {}

/**
 * Uploads and HEAD-verifies the build's referenced objects on the asset CDN before the caller flips the live pointer.
 * A failure refuses the publish, so the previous build stays live. No CDN configured: nothing to do.
 */
export async function uploadBuildObjects(deps: AppDeps, files: string): Promise<void> {
  const dir = loadEnv('api', { OGM_ASSET_CDN_DIR: { kind: 'path', required: false } }).OGM_ASSET_CDN_DIR;
  const target = deps.assetCdn ?? (dir ? new FsCdnTarget(dir) : undefined);
  if (!target) return;
  try {
    await publishBuildObjects(target, files, join(deps.config.gamesRoot, '_a'));
  } catch (error) {
    throw new PublishFailure(`cdn_${error instanceof CdnPublishError ? error.code : 'upload_failed'}`);
  }
}

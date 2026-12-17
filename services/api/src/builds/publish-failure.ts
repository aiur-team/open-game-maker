import { join } from 'node:path';

import { CdnPublishError, FsCdnTarget, publishBuildObjects } from '@ogm/asset-cdn';
import { loadEnv } from '@ogm/config';

import type { AppDeps } from '../app/types.js';

export class PublishFailure extends Error {}

const env = loadEnv('api', { OGM_ASSET_CDN_DIR: { kind: 'path', required: false } });
const configuredCdn = env.OGM_ASSET_CDN_DIR ? new FsCdnTarget(env.OGM_ASSET_CDN_DIR) : undefined;

/**
 * Uploads and HEAD-verifies the build's referenced objects on the asset CDN before the caller flips the live pointer.
 * A failure refuses the publish, so the previous build stays live. No CDN configured: nothing to do.
 */
export async function uploadBuildObjects(deps: AppDeps, files: string): Promise<void> {
  const target = deps.assetCdn ?? configuredCdn;
  if (!target) return;
  try {
    await publishBuildObjects(target, files, join(deps.config.gamesRoot, '_a'));
  } catch (error) {
    throw new PublishFailure(`cdn_${error instanceof CdnPublishError ? error.code : 'upload_failed'}`);
  }
}

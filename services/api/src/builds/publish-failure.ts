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
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';

export class PublishFailure extends Error {}

/** The frame runtime the games host serves, or undefined when this host has no built bundle. */
async function frameRuntime(deps: AppDeps): Promise<string | undefined> {
  if (deps.frameRuntimeSource !== undefined) return deps.frameRuntimeSource || undefined;
  try {
    return await readFile(fileURLToPath(import.meta.resolve('@gm/host/frame-runtime-bundle')), 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Uploads and HEAD-verifies the build's referenced objects on the asset CDN before the caller flips the live pointer,
 * then the frame runtime, entry and build ref the games Worker serves it with (#3324). A failure refuses the publish,
 * so the previous build stays live. No CDN configured: nothing to do.
 */
export async function uploadBuildObjects(deps: AppDeps, files: string, gameId: string, buildId: string): Promise<void> {
  const build = { gameId, buildId };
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
    const { manifest } = await publishBuildObjects(target, files, join(deps.config.gamesRoot, '_a'));
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, build.gameId)).get();
    const runtimeSource = await frameRuntime(deps);
    // Without the runtime the ref has no entry and prod could not play this build: keep the old one live.
    if (!runtimeSource) throw new CdnPublishError('frame_runtime_missing');
    await publishFrameObjects(target, files, {
      ...build,
      manifest,
      // Anyone may play it (game.play for a listed, released game), so the Worker serves it without a token.
      public:
        !!game &&
        !game.test &&
        game.delistedAt === null &&
        game.visibility === 'listed' &&
        game.releaseState === 'released',
      runtimeSource,
    });
  } catch (error) {
    throw new PublishFailure(`cdn_${error instanceof CdnPublishError ? error.code : 'upload_failed'}`);
  }
}

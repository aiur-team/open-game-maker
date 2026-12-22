import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CdnPublishError,
  cdnTargetFromEnv,
  publishBuildObjects,
  publishFrameObjects,
  type CdnTarget,
} from '@ogm/asset-cdn';
import { loadEnv } from '@ogm/config';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';

export class PublishFailure extends Error {}

/** The asset CDN did not take the build. Nothing is wrong with the build itself. */
export class CdnStoreFailure extends PublishFailure {}

const STORE_FAULTS = ['head_failed', 'upload_failed', 'head_missing', 'head_mismatch'];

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
 * then the frame runtime, entry and build ref the games Worker serves it with (#3324). The ref goes last, so a build
 * that is only partly uploaded never counts as there. Throws on any failure. No CDN configured: nothing to do.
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
    if (error instanceof CdnPublishError && STORE_FAULTS.includes(error.code)) {
      throw new CdnStoreFailure(`cdn_${error.code}`);
    }
    throw new PublishFailure(`cdn_${error instanceof CdnPublishError ? error.code : 'upload_failed'}`);
  }
}

/**
 * The publish's upload. When the store still fails after its retries, the build goes live anyway: this host serves it,
 * and without its ref the games Worker does not know it. The log and the attention file name it for a repeat. A build
 * that is wrong in itself, or a wrong CDN setup, still refuses the publish.
 */
export async function uploadOrServeLocally(
  deps: AppDeps,
  files: string,
  gameId: string,
  buildId: string,
): Promise<void> {
  try {
    await uploadBuildObjects(deps, files, gameId, buildId);
  } catch (error) {
    if (!(error instanceof CdnStoreFailure)) throw error;
    deps.log({ event: 'cdn_upload_incomplete', gameId, buildId, reason: error.message });
    const { OGM_ASSET_CDN_ATTENTION: attention } = loadEnv('api', {
      OGM_ASSET_CDN_ATTENTION: { kind: 'path', required: false },
    });
    if (!attention) return;
    const time = new Date().toISOString().slice(11, 16);
    const line = `- ${time}Z HS_ATTENTION asset-cdn: ${buildId} of ${gameId} is live from this host only (${error.message}); repeat its upload\n`;
    await appendFile(attention, line, { mode: 0o600 }).catch((failure: unknown) =>
      deps.log({ event: 'cdn_attention_failed', reason: (failure as Error).message }),
    );
  }
}

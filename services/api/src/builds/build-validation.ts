import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { builtGameManifestSchema, creditsDocumentSchema, DesignDocSchema, gameDescriptionSchema } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { mayHoldGrantedFiles } from '../games/file-grants.js';
import { catalogueAssetAccess, restrictedAssets } from '../games/listing.js';
import { scanBuild } from '../gameplay/paid-integrations.js';
import { paidApisDuringGameplay } from '../gameplay/policy.js';
import { packageScenePool } from '../scenes/packaged-pool.js';
import { PublishFailure } from './publish-failure.js';
import type { BuildReleaseNotes } from './release-notes.js';
import { hasDeclaredUiLibrary, verifyUiLibraryContents } from './ui-library.js';

export async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
}

async function validateBuildArchive(deps: AppDeps, files: string) {
  const manifest = builtGameManifestSchema.safeParse(await readJson(join(files, 'manifest.json')));
  if (!manifest.success || !(await hasDeclaredUiLibrary(files, manifest.data.uiLibrary)))
    throw new PublishFailure('manifest_invalid');
  if (manifest.data.description !== undefined && !gameDescriptionSchema.safeParse(manifest.data.description).success)
    throw new PublishFailure('manifest_invalid');
  if (!DesignDocSchema.safeParse(await readJson(join(files, 'design', 'design.json'))).success)
    throw new PublishFailure('design_invalid');
  if (!creditsDocumentSchema.safeParse(await readJson(join(files, 'credits.json'))).success)
    throw new PublishFailure('credits_invalid');
  if (!(await verifyUiLibraryContents(files, manifest.data.uiLibrary))) throw new PublishFailure('manifest_invalid');
  const integrations = await scanBuild(files);
  if (integrations.credentials.length > 0) throw new PublishFailure('provider_credential');
  if (integrations.paid.length > 0 && !paidApisDuringGameplay(deps.db)) throw new PublishFailure('paid_integration');
  return manifest.data;
}

/** Checks an unpacked build, then puts the creator's scenes into it, so that they are hashed and sealed with the rest. */
export async function prepareBuildArchive(deps: AppDeps, gameId: string, files: string) {
  const manifest = await validateBuildArchive(deps, files);
  await packageScenePool(deps, gameId, files, manifest);
  return manifest;
}

export class LegacyAssetRightsFailure extends PublishFailure {}

/** The legacy player path accepts a tested main build before a release exists. */
export function legacyAssetRightsFailure(
  deps: AppDeps,
  { gameId }: { gameId: string },
  branch: string | undefined,
  files: string,
  releaseNotes: BuildReleaseNotes | undefined,
) {
  if (deps.config.artifactReleaseGate || branch !== 'main') return undefined;
  const game = deps.db
    .select({ visibility: schema.games.visibility })
    .from(schema.games)
    .where(eq(schema.games.id, gameId))
    .get();
  if (game?.visibility !== 'listed') return undefined;
  if (mayHoldGrantedFiles(deps.db, gameId, JSON.stringify(releaseNotes)))
    return new LegacyAssetRightsFailure('asset_rights');
  try {
    const access = catalogueAssetAccess(deps.config.instanceAudience);
    return restrictedAssets(files, access).length > 0 ? new LegacyAssetRightsFailure('asset_rights') : undefined;
  } catch {
    return new LegacyAssetRightsFailure('assets_lock_unreadable');
  }
}

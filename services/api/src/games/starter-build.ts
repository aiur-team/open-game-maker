import { initialReleaseFields } from '../builds/release-notes.js';
import { createHash, randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { builtGameManifestSchema, creditsDocumentSchema, DesignDocSchema } from '@ogm/contracts';
import { AssetsLockSchema } from '@ogm/contracts/assets';
import { schema } from '@ogm/db';
import { buildDir, markComplete } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { completeBuildCache } from '../builds/cache-plan.js';
import { hasDeclaredUiLibrary, verifyUiLibraryContents } from '../builds/ui-library.js';
import { ensureMainBranch, stableId } from '../design/store.js';

/** Install a prebuilt template as a private draft, without replacing a build that has already landed. */
export async function installStarterBuild(
  deps: AppDeps,
  gameId: string,
  gitSha: string,
  source: string,
): Promise<void> {
  if (!/^[0-9a-f]{40}$/.test(gitSha)) throw new Error('starter_sha_invalid');
  const readJson = async (...path: string[]) => JSON.parse(await readFile(join(source, ...path), 'utf8')) as unknown;
  const manifest = builtGameManifestSchema.parse(await readJson('manifest.json'));
  const localLock = join(source, 'assets.lock.json');
  const templateLock = join(source, '..', '..', 'assets.lock.json');
  const localLockStat = await lstat(localLock).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  const templateLockStat = localLockStat
    ? undefined
    : await lstat(templateLock).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
  if (!(await hasDeclaredUiLibrary(source, manifest.uiLibrary))) throw new Error('starter_manifest_invalid');
  DesignDocSchema.parse(await readJson('design', 'design.json'));
  creditsDocumentSchema.parse(await readJson('credits.json'));
  if (!(await verifyUiLibraryContents(source, manifest.uiLibrary, localLockStat ? localLock : templateLock)))
    throw new Error('starter_manifest_invalid');
  // Starter assets must remain relative to their build so the isolated frame can resolve them.
  if ((await readFile(join(source, 'index.html'), 'utf8')).includes('="/assets/'))
    throw new Error('starter_root_assets');
  const achievements = await readFile(join(source, 'achievements.json')).catch(() => Buffer.alloc(0));
  const saveSchemaVersion = (manifest as Record<string, unknown>).saveSchemaVersion;
  const now = new Date();
  const buildId = stableId('build', now);
  const staging = join(deps.config.gamesRoot, '.starter', randomUUID());
  const target = buildDir(deps.config.gamesRoot, gameId, buildId);
  let installed = false;
  let moved = false;
  try {
    await mkdir(staging, { recursive: true });
    await cp(source, staging, { recursive: true });
    if (manifest.uiLibrary && !localLockStat && templateLockStat?.isFile())
      await cp(templateLock, join(staging, 'assets.lock.json'));
    // The built-in templates have no locked assets; gm build normally writes this manifest for game builds.
    await mkdir(join(staging, 'assets'), { recursive: true });
    const assetManifest = join(staging, 'assets', 'manifest.json');
    const hasAssetManifest = await readFile(assetManifest).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      },
    );
    if (!hasAssetManifest) {
      // Only gallery builds use the dist-local lock as verification input.
      const starterLocks = manifest.uiLibrary ? [localLock, templateLock] : [templateLock];
      for (const path of starterLocks) {
        const lock = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (lock !== null && AssetsLockSchema.parse(JSON.parse(lock)).assets.length > 0)
          throw new Error('starter_assets_require_build');
      }
      await writeFile(
        assetManifest,
        JSON.stringify({ version: 1, tiers: ['desktop', 'mobile', 'low'], files: {}, assets: {} }),
      );
    }
    await completeBuildCache({
      root: deps.config.gamesRoot,
      files: staging,
      gameId,
      buildId,
      previousBuildId: null,
      sdkVersion: manifest.sdk,
      privateAssets: true,
      uiLibrary: manifest.uiLibrary,
    });
    if (manifest.uiLibrary) {
      const temporaryDisplay = join(staging, `.ogm-display-${randomUUID()}.tmp`);
      await writeFile(temporaryDisplay, JSON.stringify({ uiLibrary: manifest.uiLibrary }));
      await rename(temporaryDisplay, join(staging, '.ogm-display.json'));
    }
    await markComplete(staging);
    await mkdir(join(deps.config.gamesRoot, gameId), { recursive: true });
    await rename(staging, target);
    moved = true;
    installed = deps.sqlite
      .transaction(() => {
        const branch = ensureMainBranch(deps.sqlite, gameId, { now });
        if (branch.latestBuildId !== null) return false;
        deps.db
          .insert(schema.builds)
          .values({
            id: buildId,
            gameId,
            branchId: branch.id,
            ...initialReleaseFields(gitSha),
            sdkVersion: manifest.sdk,
            saveSchemaVersion:
              Number.isSafeInteger(saveSchemaVersion) && (saveSchemaVersion as number) >= 0
                ? (saveSchemaVersion as number)
                : 0,
            achievementCatalogHash: createHash('sha256').update(achievements).digest('hex'),
            status: 'tested',
            artifact: 'present',
            artifactPath: target,
            createdAt: now.toISOString(),
          })
          .run();
        deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, branch.id)).run();
        return true;
      })
      .immediate();
  } finally {
    await rm(staging, { recursive: true, force: true });
    if (moved && !installed) await rm(target, { recursive: true, force: true });
  }
}

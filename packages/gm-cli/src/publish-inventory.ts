import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { LIBRARY_INVENTORY_FILE } from '@ogm/asset-cards';
import { AssetsLockSchema, lockEntrySchema, type AssetsLock, type LockEntry } from '@ogm/contracts';
import { z } from 'zod';

import { provenanceDestination, provenanceRefusals } from './provenance-refusals.js';

// Special files must reach the descriptor's type check without blocking the worker on open.
const inventoryReadFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const gameAssetLock = 'assets.lock.json';
const hostAssetLocks = ['loading-assets.json', 'host-media/assets.lock.json'] as const;
export const publishAssetManifests = [gameAssetLock, ...hostAssetLocks, LIBRARY_INVENTORY_FILE] as const;
/** Files of the repository itself that go out with every build. */
export const publishRepoFiles = ['manifest.json', 'design/design.json', 'achievements.json'] as const;

async function readPublishLock(game: string): Promise<AssetsLock | null> {
  const lockPath = join(game, gameAssetLock);
  const file = await open(lockPath, inventoryReadFlags).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    if (error.code === 'ELOOP') throw new Error('assets.lock.json must be a regular file');
    throw error;
  });
  if (!file) return null;
  try {
    if (!(await file.stat()).isFile()) throw new Error('assets.lock.json must be a regular file');
    return AssetsLockSchema.parse(JSON.parse(await file.readFile('utf8')));
  } finally {
    await file.close();
  }
}

const hostAssetsSchema = z.looseObject({ assets: z.array(lockEntrySchema) });
const inventoryFacts = (entry: LockEntry) => ({
  source: entry.source,
  path: entry.path,
  sha256: entry.sha256,
  files: entry.files,
  license: entry.license,
  rights: entry.rights,
});

function restrictedAssets(manifest: { audience?: unknown; assets: LockEntry[] }, allowPrivateAudience: boolean) {
  const privateManifest = manifest.audience === undefined || manifest.audience === 'private';
  return manifest.assets
    .filter(
      ({ rights }) =>
        rights.redistribution === 'none' &&
        (!allowPrivateAudience || !privateManifest || rights.audience !== 'private'),
    )
    .map(({ id }) => id);
}

/**
 * Host media is kept outside the game lock so texture budgets do not count it. Both legacy inventories are staged
 * alongside the game lock, with the same rights checks.
 */
export async function readPublishInventory(game: string, allowPrivateAudience = false) {
  const lock = await readPublishLock(game);
  const entries = [...(lock?.assets ?? [])];
  // Keep each manifest's delivery scope, including when the same asset appears in two manifests.
  const restricted = lock ? restrictedAssets(lock, allowPrivateAudience) : [];
  const hostDir = await lstat(join(game, 'host-media')).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (hostDir && !hostDir.isDirectory()) throw new Error('host-media must be a directory');
  for (const path of hostAssetLocks) {
    const file = await open(join(game, path), inventoryReadFlags).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      if (error.code === 'ELOOP') throw new Error(`${path} must be a regular file`);
      throw error;
    });
    if (!file) continue;
    let manifest: z.infer<typeof hostAssetsSchema>;
    try {
      if (!(await file.stat()).isFile()) throw new Error(`${path} must be a regular file`);
      manifest = hostAssetsSchema.parse(JSON.parse(await file.readFile('utf8')));
    } finally {
      await file.close();
    }
    if (!lock) throw new Error(`${path} needs an assets.lock.json`);
    restricted.push(...restrictedAssets(manifest, allowPrivateAudience && lock.audience !== 'public'));
    for (const entry of manifest.assets) {
      const prior = entries.find((item) => item.id === entry.id);
      if (prior && !isDeepStrictEqual(inventoryFacts(prior), inventoryFacts(entry)))
        throw new Error(`conflicting inventory entry ${entry.id}`);
      if (!prior) entries.push(entry);
    }
  }
  return {
    lock: lock ? { ...lock, assets: entries } : null,
    gameAssets: lock?.assets ?? [],
    gameAssetIds: lock?.assets.map((entry) => entry.id) ?? [],
    restricted: [...new Set(restricted)],
  };
}

/**
 * Real publish refuses every agent-made asset whose provenance record no host grant clears for this game folder and
 * its actual audience (#3215). Legacy compatibility exceptions apply to check reports only, never here. A caller
 * staging from a snapshot names the snapshot directory after the game folder.
 */
export async function readCheckedPublishInventory(
  inventoryRoot: string,
  assetsRoot: string | null,
  visibility: 'public' | 'private',
  game: string,
) {
  const inventory = await readPublishInventory(inventoryRoot);
  const { lock } = inventory;
  if (!lock) return inventory;
  const destination = provenanceDestination(lock, visibility, undefined);
  const refusals = await provenanceRefusals(assetsRoot, basename(resolve(game)), lock, destination);
  if (refusals.length) {
    throw new Error(refusals.map(({ id, path, detail }) => `${path ?? id}: ${id} ${detail}`).join('; '));
  }
  return inventory;
}

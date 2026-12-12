import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import {
  CATALOG_SNAPSHOT_PATH,
  openPublishedCatalog,
  readUsedIn,
  USED_IN_PATH,
  usedInByAsset,
  type CatalogIndex,
  type PublishedCatalog,
} from '@ogm/asset-cards';

export type CatalogSource = CatalogIndex & Partial<Pick<PublishedCatalog, 'snapshot'>>;

async function stamp(path: string): Promise<string> {
  const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;
    throw error;
  });
  return info ? `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` : '';
}

/** Observe only published files. An in-progress rebuild or a bad replacement leaves the last good snapshot readable. */
export function catalogCache(root: string | undefined): () => Promise<PublishedCatalog | undefined> {
  if (!root) return async () => undefined;
  const path = join(root, CATALOG_SNAPSHOT_PATH);
  const usagePath = join(root, USED_IN_PATH);
  let current: PublishedCatalog | undefined;
  let usage: PublishedCatalog['usedIn'];
  let lastSnapshot: string | undefined;
  let lastUsage: string | undefined;
  let loading: Promise<PublishedCatalog | undefined> | undefined;

  const refresh = async () => {
    const [snapshotStamp, usageStamp] = await Promise.all([stamp(path), stamp(usagePath)]);
    const updated = snapshotStamp !== lastSnapshot && snapshotStamp ? openPublishedCatalog(root) : undefined;
    if (usageStamp !== lastUsage) {
      try {
        usage = usedInByAsset(await readUsedIn(root));
      } catch (error) {
        console.error(
          `used-in index unreadable, serving no usage: ${error instanceof Error ? error.message : String(error)}`,
        );
        usage = new Map();
      }
    }
    lastSnapshot = snapshotStamp;
    lastUsage = usageStamp;
    current = updated ?? current;
    if (current) current.usedIn = usage;
    return current;
  };

  return () => {
    loading ??= refresh()
      .catch(() => current)
      .finally(() => {
        loading = undefined;
      });
    return loading;
  };
}

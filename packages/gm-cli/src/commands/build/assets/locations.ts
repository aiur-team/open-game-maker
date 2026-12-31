import { buildPackIndex, packOf } from '@ogm/asset-cards';
import type { AssetsLock } from '@ogm/contracts';

import type { GmContext } from '../../../command.js';
import { requireAssetsRoot } from '../../../context.js';
import { downloadsOf, standInAdvice } from '../../../library-app/store.js';
import { entrySource, type Locations } from '../../../resolve.js';
import type { BuildJob } from './types.js';

/** Where the files of a lock are: in the library, or in what `gm assets use` got from the app without one. */
export async function buildLocations(ctx: GmContext, cwd: string, lock: AssetsLock): Promise<Locations> {
  const { assetsRoot, blobRoot } = ctx;
  const downloads = downloadsOf(ctx);
  if (downloads) return { cwd, assetsRoot, blobRoot, downloads };
  const packs = lock.assets.filter((entry) => entrySource(entry) === 'library').map((entry) => packOf(entry.id) ?? '');
  const collections = packs.length ? (await buildPackIndex(requireAssetsRoot(ctx), packs)).collections : {};
  return { cwd, assetsRoot, blobRoot, collections };
}

export function warnOfStandIns(ctx: GmContext, jobs: BuildJob[]): void {
  for (const { entry, standIn } of jobs.flatMap((job) => job.items))
    if (standIn) ctx.err(`${entry.id}  stand-in  ${standInAdvice(entry.id)}`);
}

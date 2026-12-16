import type { BlobHash } from '@ogm/blob-store';
import type { AppDeps } from '../app/types.js';

/** Record the owning scope before exposing a stable URL; the route rechecks access on every request. */
export async function reviewMediaUrl(
  deps: AppDeps,
  scope: `game:${string}` | 'core',
  hash: BlobHash,
  origin = deps.config.publicApiOrigin ?? deps.config.appOrigin,
): Promise<string> {
  deps.sqlite
    .prepare('INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, ?)')
    .run(`review-blob:${hash}:${scope}`, scope);
  return new URL(`/blobs/sha256/${hash.slice(7)}`, origin).toString();
}

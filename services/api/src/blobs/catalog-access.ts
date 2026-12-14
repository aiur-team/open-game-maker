import { isPublishedPublicThumbnail } from '@ogm/asset-cards/id-lookup';
import type { BlobHash } from '@ogm/blob-store';
import { loadEnv } from '@ogm/config';

const env = loadEnv('api', { OGM_ASSETS_ROOT: { kind: 'path', required: false } });

/** Unknown hashes are denied. The published lookup includes only public, non-private collections. */
export async function isPublicCatalogThumbnail(hash: BlobHash, root = env.OGM_ASSETS_ROOT): Promise<boolean> {
  return root ? isPublishedPublicThumbnail(root, hash) : false;
}

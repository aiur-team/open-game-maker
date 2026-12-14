import type { BlobHash } from '@ogm/blob-store';
import type { Context } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { isPublicCatalogThumbnail } from './catalog-access.js';
import { isChatBlobAllowed } from './chat-access.js';
import { isReportBlobAllowed } from './report-access.js';
import { isReviewBlobAllowed } from './review-access.js';
import { isNarrationBlobAllowed } from '../narration/access.js';

/** The caller must first require a signed-in user. Unknown hashes fail closed. */
export async function canReadBlob(
  c: Context<ApiBindings>,
  hash: BlobHash,
  catalog: typeof isPublicCatalogThumbnail = isPublicCatalogThumbnail,
): Promise<boolean> {
  return (
    (await isChatBlobAllowed(c, hash)) ||
    isReportBlobAllowed(c, hash) ||
    isReviewBlobAllowed(c, hash) ||
    isNarrationBlobAllowed(c, hash) ||
    (await catalog(hash).catch(() => false))
  );
}

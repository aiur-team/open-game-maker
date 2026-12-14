import { Hono } from 'hono';
import type { BlobHash } from '@ogm/blob-store';
import type { ApiBindings } from '../app/types.js';
import { requireBlobSession } from '../blobs/session.js';
import { isPublicCatalogThumbnail } from '../blobs/catalog-access.js';
import { canReadBlob } from '../blobs/access.js';

export const prefix = '/api/v1/blobs';

export function blobProxyRoutes(allowCatalog: typeof isPublicCatalogThumbnail = isPublicCatalogThumbnail) {
  return new Hono<ApiBindings>()
    .use('/sha256/*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'private, no-store');
    })
    .get('/sha256/:hex', async (c) => {
      requireBlobSession(c);
      const hex = c.req.param('hex');
      if (!/^[0-9a-f]{64}$/u.test(hex)) return c.notFound();
      const hash = `sha256:${hex}` as BlobHash;
      if (!(await canReadBlob(c, hash, allowCatalog))) return c.notFound();
      return c.redirect(`/blobs/sha256/${hex}`, 302);
    });
}

export default blobProxyRoutes();

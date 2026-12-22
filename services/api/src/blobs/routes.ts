import { homedir } from 'node:os';
import { Readable } from 'node:stream';

import { Hono } from 'hono';

import { serveAuthorizedBlob, type BlobHash } from '@ogm/blob-store';

import { isPublicApiRequest } from '../app/browser-origins.js';
import type { ApiBindings } from '../app/types.js';
import { allowedPassiveMedia } from '../artifacts/app-origin.js';
import { requireBlobSession } from './session.js';
import { hookSecretFiles } from '../internal/bundle.js';
import { daemonBlobRoutes } from './daemon.js';
import { canReadBlob } from './access.js';
import { isPublicCatalogThumbnail } from './catalog-access.js';

export const prefix = '/blobs';

// A signature alone must never grant anonymous access to asset bytes.
export function blobRoutes(catalog: typeof isPublicCatalogThumbnail = isPublicCatalogThumbnail) {
  return new Hono<ApiBindings>()
    .use('/sha256/*', async (c, next) => {
      await next();
      const served = c.res.status === 200 || c.res.status === 206;
      c.header('Cache-Control', served ? 'private, max-age=31536000, immutable' : 'private, no-store');
      const asset = c.get('assetAuthenticated') === true;
      if (!served || (!asset && !isPublicApiRequest(c.get('deps').config, c.req.url))) return;
      const type = c.res.headers.get('Content-Type')?.split('/', 1)[0];
      const embed = (type === 'image' || type === 'audio' || type === 'video') && allowedPassiveMedia(c, type);
      c.header('Vary', 'Referer, Sec-Fetch-Site, Sec-Fetch-Mode, Sec-Fetch-Dest', { append: true });
      // The cross-site asset origin's URL carries its pass, so the app (another site) may embed it.
      c.header('Cross-Origin-Resource-Policy', embed ? (asset ? 'cross-origin' : 'same-site') : 'same-origin');
    })
    .get('/sha256/:hex', async (c) => {
      requireBlobSession(c);
      const { blobStore } = c.get('deps');
      const hex = c.req.param('hex');
      if (!/^[0-9a-f]{64}$/u.test(hex)) return c.notFound();
      const hash = `sha256:${hex}` as BlobHash;
      if (!(await canReadBlob(c, hash, catalog))) return c.notFound();
      const range = c.req.method === 'GET' ? c.req.header('range') : undefined;
      const result = await serveAuthorizedBlob(blobStore, hash, range);
      const body = result.stream ? (Readable.toWeb(result.stream as Readable) as ReadableStream) : null;
      return new Response(body, { status: result.status, headers: result.headers });
    })
    .route('/daemon', daemonBlobRoutes({ daemonForSecret: hookSecretFiles(homedir()) }));
}

export default blobRoutes();

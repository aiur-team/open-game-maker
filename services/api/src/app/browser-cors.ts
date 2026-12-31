import { cors } from 'hono/cors';
import type { MiddlewareHandler } from 'hono';

import { isPublicApiRequest } from './browser-origins.js';
import { isAssetOriginRequest } from '../artifacts/asset-token.js';
import type { ApiBindings } from './types.js';

const allowMethods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
/** Every header the app sends; prod passes these on to the studio too (studio-pass.ts). */
export const allowHeaders = [
  'accept',
  'authorization',
  'content-encoding',
  'content-type',
  'idempotency-key',
  'if-match',
  'if-none-match',
  'last-event-id',
  'range',
  'x-file-name',
  'x-ogm-artifact-request',
  'x-ogm-asset-lock-recovery',
  'x-ogm-expected-session-id',
  'x-ogm-expected-user-id',
  'x-ogm-frame-binding',
  'x-ogm-live-transport',
  'x-ogm-play-id',
  'x-ogm-scene-grant',
  'x-ogm-web-build',
  'x-save-branch',
  'x-save-build',
  'x-save-format',
  'x-save-label',
  'x-save-migrated-from',
  'x-save-reason',
  'x-save-release',
  'x-save-revision',
  'x-save-schema',
  'x-save-user',
];
const exposeHeaders = [
  // The web tells how old an answer is by the server's clock, not the device's.
  'date',
  'age',
  'accept-ranges',
  'content-range',
  'etag',
  'retry-after',
  'x-ogm-asset-content-type',
  'x-ogm-capability',
  'x-ogm-platform-role',
  'x-ogm-transformed-integrity',
  'x-ogm-user-id',
  'x-request-id',
  'x-save-branch',
  'x-save-build',
  'x-save-format',
  'x-save-migrated-from',
  'x-save-release',
  'x-save-revision',
  'x-save-schema',
];
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

export function browserCors(): MiddlewareHandler<ApiBindings> {
  const allow = cors({
    origin: (origin) => origin,
    credentials: true,
    allowMethods,
    allowHeaders,
    exposeHeaders,
    maxAge: 600,
  });
  return async (c, next) => {
    const { config } = c.get('deps');
    // The app reads asset-origin bytes across sites with a signed token; only the app origin may read them (#3305).
    if (isAssetOriginRequest(config, c.req.raw)) {
      if (c.req.header('origin') === new URL(config.appOrigin).origin) return allow(c, next);
      if (c.req.method === 'OPTIONS' && c.req.header('access-control-request-method')) return c.notFound();
      await next();
      c.header('Vary', 'Origin', { append: true });
      return;
    }
    if (!/^\/(?:api|auth|blobs)(?:\/|$)/u.test(c.req.path) || !isPublicApiRequest(config, c.req.url)) return next();
    const origin = c.req.header('origin');
    const site = c.req.header('sec-fetch-site');
    if (origin === new URL(config.appOrigin).origin && (!site || site === 'same-site')) return allow(c, next);

    if (
      (c.req.method === 'OPTIONS' && c.req.header('access-control-request-method')) ||
      (!safeMethods.has(c.req.method) && (origin || site === 'same-site' || site === 'cross-site'))
    ) {
      c.header('Vary', 'Origin', { append: true });
      return c.notFound();
    }
    await next();
    c.header('Vary', 'Origin', { append: true });
  };
}

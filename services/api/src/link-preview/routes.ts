import type { Context } from 'hono';
import { Hono } from 'hono';

import type { ApiBindings, AppDeps } from '../app/types.js';
import { clientIp, createRateLimiter } from '../auth/rate-limit.js';
import { readPreviewImage, resolveGamePreview, resolveInvitePreview, type PreviewSurface } from './preview.js';

export const prefix = '/api/v1/link-preview';

const codeLimiters = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();

export function setup(deps: AppDeps): void {
  codeLimiters.set(deps, createRateLimiter(10));
}

function limiterFor(deps: AppDeps): ReturnType<typeof createRateLimiter> {
  let limiter = codeLimiters.get(deps);
  if (!limiter) {
    limiter = createRateLimiter(10);
    codeLimiters.set(deps, limiter);
  }
  return limiter;
}

// One refusal shape for unknown, private, delisted, test, coming-soon, invalid-code and invalid-image probes.
function previewNotFound(c: Context<ApiBindings>): Response {
  c.header('cache-control', 'no-store');
  return c.json({ error: 'not_found' }, 404);
}

const routes = new Hono<ApiBindings>()
  .get('/game/:id', async (c) => {
    const preview = await resolveGamePreview(c.get('deps'), c.req.param('id'), 'id', c.req.raw);
    if (!preview) return previewNotFound(c);
    c.header('cache-control', 'public, max-age=300');
    return c.json(preview);
  })
  .get('/play/:ref', async (c) => {
    const preview = await resolveGamePreview(c.get('deps'), c.req.param('ref'), 'ref', c.req.raw);
    if (!preview) return previewNotFound(c);
    c.header('cache-control', 'public, max-age=300');
    return c.json(preview);
  })
  .get('/invite', async (c) => {
    // Code arrives in a header so it never enters URL paths, query strings, or request logs.
    const surface: PreviewSurface = c.req.query('surface') === 'welcome' ? 'welcome' : 'join';
    const deps = c.get('deps');
    const preview = await resolveInvitePreview(
      deps,
      c.req.header('x-ogm-preview-code'),
      surface,
      clientIp(c.req.raw.headers),
      limiterFor(deps),
      c.req.raw,
    );
    if (!preview) return previewNotFound(c);
    c.header('cache-control', 'no-store');
    return c.json(preview);
  })
  .get('/image/:token', async (c) => {
    const image = await readPreviewImage(c.get('deps'), c.req.param('token'));
    if (!image) return previewNotFound(c);
    c.header('cache-control', 'public, max-age=31536000, immutable');
    c.header('content-type', image.type);
    c.header('content-security-policy', "default-src 'none'; sandbox");
    c.header('x-content-type-options', 'nosniff');
    return c.body(new Uint8Array(image.bytes));
  });

export default routes;

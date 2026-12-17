import type { Context } from 'hono';
import type { ApiBindings } from '../app/types.js';
import { isPublicApiRequest, isTrustedAppOrigin } from '../app/browser-origins.js';
export { sessionHeaders } from './asset-token.js';

/** The app's parent window is trusted, never an opaque game frame or another same-site sibling. */
export function allowedArtifactRequest(c: Context<ApiBindings>): boolean {
  const deps = c.get('deps');
  const site = c.req.header('sec-fetch-site');
  const origin = c.req.header('origin');
  // The asset origin is another site; its signed token stands in for the cookie, and only the app may read it.
  if (c.get('assetAuthenticated')) return origin === new URL(deps.config.appOrigin).origin;
  if (!site || site === 'same-origin') return !origin || isTrustedAppOrigin(deps.config, origin);
  return (
    site === 'same-site' &&
    isPublicApiRequest(deps.config, c.req.url) &&
    origin === new URL(deps.config.appOrigin).origin
  );
}

/** Media elements and CSS images can send a credentialed request without a CORS Origin header. */
export function allowedPassiveMedia(c: Context<ApiBindings>, destination: 'image' | 'audio' | 'video'): boolean {
  const { config } = c.get('deps');
  const referer = c.req.header('referer');
  // An asset-origin media URL carries its own signed pass, so the embedding page needs no same-site check.
  if (c.get('assetAuthenticated'))
    return (
      (c.req.method === 'GET' || c.req.method === 'HEAD') &&
      c.req.header('sec-fetch-mode') === 'no-cors' &&
      c.req.header('sec-fetch-dest') === destination &&
      !c.req.header('origin')
    );
  return (
    (c.req.method === 'GET' || c.req.method === 'HEAD') &&
    c.req.header('sec-fetch-site') === 'same-site' &&
    c.req.header('sec-fetch-mode') === 'no-cors' &&
    c.req.header('sec-fetch-dest') === destination &&
    !c.req.header('origin') &&
    !!referer &&
    URL.canParse(referer) &&
    new URL(referer).origin === new URL(config.appOrigin).origin &&
    isPublicApiRequest(config, c.req.url)
  );
}

/** A passive image gets a resource policy the embedding app can load; a CORS read stays same-origin. */
export function mediaProtection(c: Context<ApiBindings>): 'cross-origin' | 'same-site' | 'same-origin' | null {
  // On the cross-site asset origin the image's URL holds its pass, so the app (another site) may embed it.
  if (allowedPassiveMedia(c, 'image')) return c.get('assetAuthenticated') ? 'cross-origin' : 'same-site';
  return allowedArtifactRequest(c) ? 'same-origin' : null;
}

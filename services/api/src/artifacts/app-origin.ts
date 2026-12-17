import type { Context } from 'hono';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { isPublicApiRequest } from '../app/browser-origins.js';

/** The same origins trusted by app authentication may initiate an app-origin asset request. */
export function allowedAppOrigin(deps: AppDeps, origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    return origin === new URL(deps.config.appOrigin).origin || (deps.config.previewOrigins ?? []).includes(origin);
  } catch {
    return false;
  }
}

/** The app's parent window is trusted, never an opaque game frame or another same-site sibling. */
export function allowedArtifactRequest(c: Context<ApiBindings>): boolean {
  const deps = c.get('deps');
  const site = c.req.header('sec-fetch-site');
  const origin = c.req.header('origin');
  if (!site || site === 'same-origin') return allowedAppOrigin(deps, origin);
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

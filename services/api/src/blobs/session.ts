import type { Context } from 'hono';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';

/** Blob reads use a browser session cookie or an asset pass, never a bearer credential. */
export function requireBlobSession(c: Context<ApiBindings>) {
  // On the asset origin a signed pass in the URL stands in for the app's cookie (#3305).
  if (c.get('assetAuthenticated')) return requirePrincipal(c, ['user']);
  if (!c.req.header('cookie') || c.req.header('authorization')) throw new HttpError(401, 'unauthenticated');
  return requirePrincipal(c, ['user']);
}

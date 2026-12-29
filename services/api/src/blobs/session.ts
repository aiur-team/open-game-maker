import type { Context } from 'hono';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';

/** Blob reads use a browser session cookie or an asset pass, never another bearer credential. */
export function requireBlobSession(c: Context<ApiBindings>) {
  // On the asset origin a signed pass in the URL stands in for the app's cookie (#3305).
  if (c.get('assetAuthenticated')) return requirePrincipal(c, ['user']);
  // An agent has no cookie; what it may read follows from its user's rights on each blob (#4691).
  const principal = c.get('principal');
  if (principal.kind === 'user' && principal.agent) return principal;
  if (!c.req.header('cookie') || c.req.header('authorization')) throw new HttpError(401, 'unauthenticated');
  return requirePrincipal(c, ['user']);
}

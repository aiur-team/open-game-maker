import type { Context } from 'hono';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';

/** Blob reads use a browser session cookie, never a bearer credential. */
export function requireBlobSession(c: Context<ApiBindings>) {
  if (!c.req.header('cookie') || c.req.header('authorization')) throw new HttpError(401, 'unauthenticated');
  return requirePrincipal(c, ['user']);
}

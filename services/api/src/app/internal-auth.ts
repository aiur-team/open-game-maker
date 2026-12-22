import { createHash, timingSafeEqual } from 'node:crypto';

import type { Context } from 'hono';

import { HttpError } from './errors.js';
import type { ApiBindings } from './types.js';

export function sameSecret(given: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

// The internal credential in its own header, so a scoped request token and the shared internal secret never mix. The
// Executor's unit and the game's own agents carry this secret for the private New Game routes.
export function hasInternalCredential(c: Context<ApiBindings>): boolean {
  const given = c.req.header('x-ogm-internal');
  return given !== undefined && given !== '' && sameSecret(given, c.get('deps').config.internalToken);
}

export function requireOperator(c: Context<ApiBindings>): void {
  if (!hasInternalCredential(c)) throw new HttpError(401, 'unauthenticated');
}

// The operator's publish job carries this creator id. It is shaped like a user id (`Id`) so the job reads like any
// other in the game's history, and no user row carries it, so it never matches a member filter or an inbox.
export const PUBLISH_ACTOR = 'u_00000000-0000-4000-8000-000000000000';

// "Bearer <token>" from the Authorization header, or null when the header is absent or not a bearer.
export function bearerToken(c: Context<ApiBindings>): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '');
  return match ? match[1] : null;
}
